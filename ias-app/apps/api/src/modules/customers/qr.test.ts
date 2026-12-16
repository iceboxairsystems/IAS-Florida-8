import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  QR_TOKEN_ALPHABET,
  QR_TOKEN_LENGTH,
  formatQrToken,
  normalizeQrToken,
  type EquipmentDto,
  type EquipmentQrDto,
  type JobDetailDto,
  type PortalEquipmentDetailDto,
  type PropertyQrSheetDto,
  type QrLookupDto,
} from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { auditLog, equipment, jobAssignments } from '../../db/schema';
import { generateQrToken } from '../../lib/qr';
import { insertEquipment, insertJob } from './test-fixtures';

let t: TestContext;
let owner: TestActor;
let dispatcher: TestActor;
let technician: TestActor;

beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => {
  await t.reset();
  owner = await t.staff('owner');
  dispatcher = await t.staff('dispatcher');
  technician = await t.staff('technician');
});
afterAll(async () => t.close());

type Method = 'GET' | 'POST';
const team = (method: Method, url: string, actor?: { headers: Record<string, string> }, payload?: unknown) =>
  t.app.inject({
    method,
    url: `/api/v1/team${url}`,
    ...(actor ? { headers: actor.headers } : {}),
    ...(method === 'POST' ? { payload: (payload ?? {}) as object } : {}),
  });
const portal = (url: string, actor?: { headers: Record<string, string> }, headers: Record<string, string> = {}) =>
  t.app.inject({ method: 'GET', url: `/api/v1/portal${url}`, headers: { ...(actor?.headers ?? {}), ...headers } });

const TOKEN_RE = new RegExp(`^[${QR_TOKEN_ALPHABET}]{${QR_TOKEN_LENGTH}}$`);
const MISSING = '00000000-0000-4000-8000-000000000000';

/** A customer with one unit, and a technician job at that address when `assign` is given. */
async function unitAt(assign?: TestActor) {
  const c = await t.customer();
  const unit = await insertEquipment(t.db, c.propertyId, { name: 'Upstairs AC', model: '24ACC636' });
  if (assign) {
    const job = await insertJob(t.db, c.id, c.propertyId, { status: 'scheduled', completedAt: null });
    await t.db.insert(jobAssignments).values({ jobId: job.id, staffUserId: assign.id, isLead: true });
  }
  return { customerId: c.id, propertyId: c.propertyId, unit };
}

describe('QR tokens', () => {
  it('are 12 characters from the unambiguous alphabet, and unique', () => {
    expect(QR_TOKEN_ALPHABET).not.toMatch(/[01OIL]/);
    expect(new Set(QR_TOKEN_ALPHABET).size).toBe(QR_TOKEN_ALPHABET.length);
    const seen = new Set<string>();
    const used = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const token = generateQrToken();
      expect(token).toMatch(TOKEN_RE);
      seen.add(token);
      for (const ch of token) used.add(ch);
    }
    expect(seen.size).toBe(2000);
    // Every symbol shows up: the draw covers the whole alphabet.
    expect(used.size).toBe(QR_TOKEN_ALPHABET.length);
  });

  it('are read back however they are typed', () => {
    expect(normalizeQrToken('abcd-efgh-jkmn')).toBe('ABCDEFGHJKMN');
    expect(normalizeQrToken(' ABCD EFGH JKMN ')).toBe('ABCDEFGHJKMN');
    expect(normalizeQrToken('ABCDEFGHJKM0')).toBeNull(); // zero is not in the alphabet
    expect(normalizeQrToken('ABCDEFGHJK')).toBeNull();
    expect(normalizeQrToken(undefined)).toBeNull();
    expect(formatQrToken('ABCDEFGHJKMN')).toBe('ABCD-EFGH-JKMN');
  });

  it('are unique in the database', async () => {
    const { propertyId } = await unitAt();
    const a = await insertEquipment(t.db, propertyId, { qrToken: 'ABCDEFGHJKMN' });
    expect(a.qrToken).toBe('ABCDEFGHJKMN');
    await expect(insertEquipment(t.db, propertyId, { qrToken: 'ABCDEFGHJKMN' })).rejects.toThrow();
  });
});

describe('POST /team/equipment/:id/qr', () => {
  it('creates the code once and returns the same one after (idempotent)', async () => {
    const { unit, propertyId } = await unitAt();
    const first = await team('POST', `/equipment/${unit.id}/qr`, dispatcher);
    expect(first.statusCode).toBe(200);
    const body = first.json<EquipmentQrDto>();
    expect(body.token).toMatch(TOKEN_RE);
    expect(body.url).toBe(`${t.config.PUBLIC_CLIENT_APP_URL}/q/${body.token}`);
    expect(body).toMatchObject({
      equipmentId: unit.id,
      propertyId,
      equipment: { type: 'split_system', name: 'Upstairs AC', brand: 'Carrier', model: '24ACC636' },
    });
    // The sticker never carries the customer or the address.
    expect(JSON.stringify(body)).not.toMatch(/Ocean Dr|Customer \d/);

    const again = await team('POST', `/equipment/${unit.id}/qr`, owner, { rotate: false });
    expect(again.json<EquipmentQrDto>().token).toBe(body.token);

    // Printed twice at the same time: still one code.
    const other = await insertEquipment(t.db, propertyId);
    const both = await Promise.all([
      team('POST', `/equipment/${other.id}/qr`, owner),
      team('POST', `/equipment/${other.id}/qr`, dispatcher),
    ]);
    expect(both.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(both[0]!.json<EquipmentQrDto>().token).toBe(both[1]!.json<EquipmentQrDto>().token);

    const created = await t.db.select().from(auditLog).where(eq(auditLog.action, 'equipment.qr_created'));
    expect(created.map((a) => a.entityId).sort()).toEqual([unit.id, other.id].sort());
    expect(JSON.stringify(created.map((a) => a.metadata))).not.toContain(body.token);
  });

  it('rotates the code for the office: the old sticker stops working', async () => {
    const { unit, customerId } = await unitAt();
    const old = (await team('POST', `/equipment/${unit.id}/qr`, owner)).json<EquipmentQrDto>().token;
    const rotated = await team('POST', `/equipment/${unit.id}/qr`, dispatcher, { rotate: true });
    expect(rotated.statusCode).toBe(200);
    const fresh = rotated.json<EquipmentQrDto>().token;
    expect(fresh).toMatch(TOKEN_RE);
    expect(fresh).not.toBe(old);

    const me = await t.portalUser(customerId);
    expect((await portal(`/qr/${old}`, me)).statusCode).toBe(404);
    expect((await portal(`/qr/${fresh}`, me)).json()).toMatchObject({ equipmentId: unit.id });
    const audits = await t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'equipment.qr_rotated'), eq(auditLog.entityId, unit.id)));
    expect(audits).toHaveLength(1);
  });

  it('lets a technician print stickers only where they have an assigned job', async () => {
    const mine = await unitAt(technician);
    const theirs = await unitAt();

    const ok = await team('POST', `/equipment/${mine.unit.id}/qr`, technician);
    expect(ok.statusCode).toBe(200);
    const token = ok.json<EquipmentQrDto>().token;

    // Not theirs: 404 (as for jobs), and nothing was created.
    const refused = await team('POST', `/equipment/${theirs.unit.id}/qr`, technician);
    expect(refused.statusCode).toBe(404);
    const [row] = await t.db.select().from(equipment).where(eq(equipment.id, theirs.unit.id));
    expect(row!.qrToken).toBeNull();
    expect((await team('POST', `/equipment/${MISSING}/qr`, technician)).statusCode).toBe(404);

    // Technicians can't replace a code (the office can).
    const rotate = await team('POST', `/equipment/${mine.unit.id}/qr`, technician, { rotate: true });
    expect(rotate.statusCode).toBe(403);
    expect(rotate.json<{ error: { message: string } }>().error.message).toBe('Only the office can replace a QR code');
    const es = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/equipment/${mine.unit.id}/qr`,
      headers: { ...technician.headers, 'accept-language': 'es' },
      payload: { rotate: true },
    });
    expect(es.json<{ error: { message: string } }>().error.message).toBe('Solo la oficina puede reemplazar un código QR');
    // ...and on someone else's unit the answer is still 404, not 403.
    expect((await team('POST', `/equipment/${theirs.unit.id}/qr`, technician, { rotate: true })).statusCode).toBe(404);
    const [kept] = await t.db.select().from(equipment).where(eq(equipment.id, mine.unit.id));
    expect(kept!.qrToken).toBe(token);
  });

  it('validates the body and needs a staff session', async () => {
    const { unit, customerId } = await unitAt();
    expect((await team('POST', `/equipment/${unit.id}/qr`, owner, { rotate: 'yes' })).statusCode).toBe(400);
    expect((await team('POST', '/equipment/not-a-uuid/qr', owner)).statusCode).toBe(400);
    expect((await team('POST', `/equipment/${unit.id}/qr`)).statusCode).toBe(401);
    const customer = await t.portalUser(customerId);
    expect((await team('POST', `/equipment/${unit.id}/qr`, customer)).statusCode).toBe(401);
  });

  it('shows the code and link in the equipment of the office and the technician', async () => {
    const { unit, propertyId } = await unitAt(technician);
    const before = (await team('GET', `/equipment/${unit.id}`, dispatcher)).json<EquipmentDto>();
    expect(before).toMatchObject({ qrToken: null, qrUrl: null });
    const { token, url } = (await team('POST', `/equipment/${unit.id}/qr`, dispatcher)).json<EquipmentQrDto>();
    const after = (await team('GET', `/properties/${propertyId}/equipment`, owner)).json<{ items: EquipmentDto[] }>();
    expect(after.items[0]).toMatchObject({ qrToken: token, qrUrl: url });

    const [assignment] = await t.db.select().from(jobAssignments).where(eq(jobAssignments.staffUserId, technician.id));
    const job = (await team('GET', `/jobs/${assignment!.jobId}`, technician)).json<JobDetailDto>();
    expect(job.equipment.find((e) => e.id === unit.id)).toMatchObject({ qrToken: token, qrUrl: url });
  });
});

describe('POST /team/properties/:id/equipment-qr (sheet of stickers)', () => {
  it('returns a code for every active unit at the address, creating the missing ones', async () => {
    const { unit, propertyId } = await unitAt(technician);
    const second = await insertEquipment(t.db, propertyId, { type: 'air_handler', name: 'Air handler' });
    await insertEquipment(t.db, propertyId, { name: 'Old unit', status: 'retired' });
    const existing = (await team('POST', `/equipment/${unit.id}/qr`, owner)).json<EquipmentQrDto>().token;

    const res = await team('POST', `/properties/${propertyId}/equipment-qr`, technician);
    expect(res.statusCode).toBe(200);
    const sheet = res.json<PropertyQrSheetDto>();
    expect(sheet.propertyId).toBe(propertyId);
    expect(sheet.items.map((i) => i.equipmentId)).toEqual([unit.id, second.id]);
    expect(sheet.items[0]!.token).toBe(existing);
    expect(sheet.items[1]!.token).toMatch(TOKEN_RE);

    // Someone else's address: 404 for a technician; the office reaches it.
    const other = await unitAt();
    expect((await team('POST', `/properties/${other.propertyId}/equipment-qr`, technician)).statusCode).toBe(404);
    expect((await team('POST', `/properties/${other.propertyId}/equipment-qr`, dispatcher)).statusCode).toBe(200);
    expect((await team('POST', `/properties/${MISSING}/equipment-qr`, owner)).statusCode).toBe(404);
  });
});

describe('GET /team/qr/:token', () => {
  it('tells staff which unit a sticker belongs to, with the same reach', async () => {
    const mine = await unitAt(technician);
    const theirs = await unitAt();
    const a = (await team('POST', `/equipment/${mine.unit.id}/qr`, owner)).json<EquipmentQrDto>().token;
    const b = (await team('POST', `/equipment/${theirs.unit.id}/qr`, owner)).json<EquipmentQrDto>().token;

    const found = await team('GET', `/qr/${a.toLowerCase()}`, technician);
    expect(found.statusCode).toBe(200);
    expect(found.json<QrLookupDto>()).toEqual({
      equipmentId: mine.unit.id,
      propertyId: mine.propertyId,
      customerId: mine.customerId,
    });
    expect((await team('GET', `/qr/${b}`, technician)).statusCode).toBe(404);
    expect((await team('GET', `/qr/${b}`, dispatcher)).json<QrLookupDto>().equipmentId).toBe(theirs.unit.id);
    expect((await team('GET', '/qr/ZZZZZZZZZZZZ', owner)).statusCode).toBe(404);
    expect((await team('GET', '/qr/not-a-token', owner)).statusCode).toBe(404);
    expect((await team('GET', `/qr/${a}`)).statusCode).toBe(401);
  });
});

describe('GET /portal/qr/:token', () => {
  it("resolves the customer's own unit and is a 404 for anything else", async () => {
    const mine = await unitAt();
    const theirs = await unitAt();
    const own = (await team('POST', `/equipment/${mine.unit.id}/qr`, owner)).json<EquipmentQrDto>().token;
    const other = (await team('POST', `/equipment/${theirs.unit.id}/qr`, owner)).json<EquipmentQrDto>().token;
    const me = await t.portalUser(mine.customerId);

    const res = await portal(`/qr/${own}`, me);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ equipmentId: mine.unit.id, staffUrl: `${t.config.PUBLIC_TEAM_APP_URL}/q/${own}` });
    expect((await portal(`/qr/${formatQrToken(own).toLowerCase()}`, me)).json()).toMatchObject({ equipmentId: mine.unit.id });

    // Another customer's sticker and a code that doesn't exist look exactly the same.
    const foreign = await portal(`/qr/${other}`, me);
    const unknown = await portal('/qr/ZZZZZZZZZZZZ', me);
    expect(foreign.statusCode).toBe(404);
    expect(unknown.statusCode).toBe(404);
    expect(foreign.json<{ error: { message: string } }>().error.message).toBe(
      unknown.json<{ error: { message: string } }>().error.message,
    );
    expect(foreign.body).not.toContain(theirs.unit.id);
    expect((await portal('/qr/%3Cscript%3E', me)).statusCode).toBe(404);

    // Customer detail carries the link to reprint their own sticker.
    const detail = (await portal(`/equipment/${mine.unit.id}`, me)).json<PortalEquipmentDetailDto>();
    expect(detail.qrToken).toBe(own);
    expect(detail.qrUrl).toBe(`${t.config.PUBLIC_CLIENT_APP_URL}/q/${own}`);
  });

  it('needs an approved customer session', async () => {
    const { unit, customerId } = await unitAt();
    const token = (await team('POST', `/equipment/${unit.id}/qr`, owner)).json<EquipmentQrDto>().token;
    expect((await portal(`/qr/${token}`)).statusCode).toBe(401);
    expect((await portal(`/qr/${token}`, owner)).statusCode).toBe(401);
    const pending = await t.portalUser(null);
    expect((await portal(`/qr/${token}`, pending)).statusCode).toBe(403);
    const ok = await t.portalUser(customerId);
    expect((await portal(`/qr/${token}`, ok)).statusCode).toBe(200);
  });

  it('is rate limited per session', async () => {
    const { customerId } = await unitAt();
    const me = await t.portalUser(customerId);
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await portal('/qr/ZZZZZZZZZZZZ', me)).statusCode);
    expect(statuses.slice(0, 30).every((s) => s === 404)).toBe(true);
    expect(statuses[30]).toBe(429);
    // Another session isn't affected.
    const other = await t.portalUser(customerId);
    expect((await portal('/qr/ZZZZZZZZZZZZ', other)).statusCode).toBe(404);
  });
});
