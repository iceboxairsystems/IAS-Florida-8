import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { EquipmentDto, EquipmentHistoryDto, PropertyDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { equipment, properties } from '../../db/schema';
import { guessCountyFromZip } from './address';
import {
  insertAttachment,
  insertEquipment,
  insertEstimate,
  insertFinding,
  insertInvoice,
  insertJob,
} from './test-fixtures';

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

const api = (
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  actor?: TestActor,
  payload?: unknown,
) =>
  t.app.inject({
    method,
    url: `/api/v1/team${url}`,
    ...(actor ? { headers: actor.headers } : {}),
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });

const MISSING = '00000000-0000-4000-8000-000000000000';

describe('guessCountyFromZip', () => {
  it('recognizes Miami-Dade and Broward ZIP codes', () => {
    expect(guessCountyFromZip('33139')).toBe('miami_dade');
    expect(guessCountyFromZip('33012')).toBe('miami_dade');
    expect(guessCountyFromZip('33032-1234')).toBe('miami_dade');
    expect(guessCountyFromZip('33301')).toBe('broward');
    expect(guessCountyFromZip('33009')).toBe('broward');
    expect(guessCountyFromZip('33441')).toBe('broward');
    expect(guessCountyFromZip('33040')).toBe('other'); // Key West
    expect(guessCountyFromZip('33401')).toBe('other'); // West Palm Beach
  });
});

describe('properties', () => {
  it('creates, lists, reads and updates addresses with a single billing address', async () => {
    const { id: customerId, propertyId: firstId } = await t.customer();
    const created = await api('POST', `/customers/${customerId}/properties`, dispatcher, {
      label: 'Rental',
      line1: '55 SW 8th St',
      line2: 'Apt 4',
      city: 'Miami',
      state: 'fl',
      zip: '33130',
      accessNotes: 'Lockbox 4321',
      isBilling: true,
    });
    expect(created.statusCode).toBe(201);
    const property: PropertyDto = created.json();
    expect(property).toMatchObject({
      state: 'FL',
      county: 'miami_dade',
      isBilling: true,
      accessNotes: 'Lockbox 4321',
    });

    const list = await api('GET', `/customers/${customerId}/properties`, dispatcher);
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((p: PropertyDto) => p.id)).toEqual([property.id, firstId]);

    // Moving the billing address and changing the ZIP re-guesses the county.
    const updated = await api('PATCH', `/properties/${firstId}`, dispatcher, {
      isBilling: true,
      zip: '33301',
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ isBilling: true, zip: '33301', county: 'broward' });
    const [other] = await t.db.select().from(properties).where(eq(properties.id, property.id));
    expect(other!.isBilling).toBe(false);

    const explicit = await api('PATCH', `/properties/${firstId}`, dispatcher, {
      zip: '33139',
      county: 'other',
    });
    expect(explicit.json().county).toBe('other');

    const read = await api('GET', `/properties/${property.id}`, dispatcher);
    expect(read.json()).toMatchObject({ id: property.id, line2: 'Apt 4', equipment: [] });
  });

  it('validates addresses', async () => {
    const { id: customerId, propertyId } = await t.customer();
    const bad = await api('POST', `/customers/${customerId}/properties`, dispatcher, {
      line1: '',
      city: 'Miami',
      zip: '3313',
      state: 'Florida',
      county: 'monroe',
    });
    expect(bad.statusCode).toBe(400);
    expect(Object.keys(bad.json().error.fields)).toEqual(
      expect.arrayContaining(['line1', 'zip', 'state', 'county']),
    );
    expect((await api('PATCH', `/properties/${propertyId}`, dispatcher, {})).statusCode).toBe(400);
    expect(
      (await api('PATCH', `/properties/${propertyId}`, dispatcher, { latitude: 120 })).statusCode,
    ).toBe(400);
  });

  it('deletes an address without history and archives one with jobs', async () => {
    const { id: customerId, propertyId } = await t.customer();
    const spare = (
      await api('POST', `/customers/${customerId}/properties`, dispatcher, {
        line1: '9 Spare St',
        city: 'Miami',
        zip: '33131',
      })
    ).json() as PropertyDto;
    const deleted = await api('DELETE', `/properties/${spare.id}`, dispatcher);
    expect(deleted.json()).toEqual({ result: 'deleted' });
    expect(await t.db.select().from(properties).where(eq(properties.id, spare.id))).toEqual([]);

    await insertJob(t.db, customerId, propertyId);
    const archived = await api('DELETE', `/properties/${propertyId}`, dispatcher);
    expect(archived.json()).toEqual({ result: 'archived' });
    const [row] = await t.db.select().from(properties).where(eq(properties.id, propertyId));
    expect(row!.archivedAt).toBeTruthy();

    // Archived addresses take no new equipment until restored.
    const blocked = await api('POST', `/properties/${propertyId}/equipment`, dispatcher, {
      type: 'split_system',
    });
    expect(blocked.statusCode).toBe(409);
    const restored = await api('POST', `/properties/${propertyId}/restore`, dispatcher);
    expect(restored.json().archivedAt).toBeNull();
  });

  it('checks permissions and existence', async () => {
    const { id: customerId, propertyId } = await t.customer();
    const body = { line1: '1 A St', city: 'Miami', zip: '33131' };
    expect(
      (await api('POST', `/customers/${customerId}/properties`, undefined, body)).statusCode,
    ).toBe(401);
    expect(
      (await api('POST', `/customers/${customerId}/properties`, technician, body)).statusCode,
    ).toBe(403);
    expect((await api('GET', `/customers/${customerId}/properties`, technician)).statusCode).toBe(
      403,
    );
    expect((await api('GET', `/properties/${propertyId}`, technician)).statusCode).toBe(403);
    expect(
      (await api('PATCH', `/properties/${propertyId}`, technician, { label: 'x' })).statusCode,
    ).toBe(403);
    expect((await api('DELETE', `/properties/${propertyId}`, technician)).statusCode).toBe(403);
    expect(
      (await api('POST', `/customers/${MISSING}/properties`, dispatcher, body)).statusCode,
    ).toBe(404);
    expect((await api('GET', `/customers/${MISSING}/properties`, dispatcher)).statusCode).toBe(404);
    expect((await api('GET', `/properties/${MISSING}`, dispatcher)).statusCode).toBe(404);
    expect((await api('DELETE', `/properties/${MISSING}`, owner)).statusCode).toBe(404);
  });
});

describe('equipment', () => {
  const unit = {
    type: 'split_system',
    name: 'Upstairs AC',
    brand: 'Trane',
    model: '4TTR6036',
    serial: 'TR-123',
    tonnage: 3,
    seer: 16.5,
    refrigerant: 'R-410A',
    filterSize: '20x25x1',
    installDate: '2019-05-01',
    warrantyExpires: '2029-05-01',
    location: 'Attic',
    notes: 'Drain line clogs often',
  };

  it('creates, lists, reads and updates equipment', async () => {
    const { propertyId } = await t.customer();
    const created = await api('POST', `/properties/${propertyId}/equipment`, dispatcher, unit);
    expect(created.statusCode).toBe(201);
    const item: EquipmentDto = created.json();
    expect(item).toMatchObject({ ...unit, status: 'active', propertyId });

    const list = await api('GET', `/properties/${propertyId}/equipment`, dispatcher);
    expect(list.json().items).toHaveLength(1);
    expect((await api('GET', `/equipment/${item.id}`, dispatcher)).json()).toMatchObject({
      serial: 'TR-123',
    });

    const updated = await api('PATCH', `/equipment/${item.id}`, dispatcher, {
      tonnage: 3.5,
      notes: '',
      status: 'retired',
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      tonnage: 3.5,
      notes: null,
      status: 'retired',
      brand: 'Trane',
    });
  });

  it('validates tonnage, SEER, refrigerant and dates', async () => {
    const { propertyId } = await t.customer();
    const res = await api('POST', `/properties/${propertyId}/equipment`, dispatcher, {
      type: 'spaceship',
      tonnage: 0.1,
      seer: 99,
      refrigerant: 'R-12',
      installDate: '2999-01-01',
    });
    expect(res.statusCode).toBe(400);
    expect(Object.keys(res.json().error.fields)).toEqual(
      expect.arrayContaining(['type', 'tonnage', 'seer', 'refrigerant', 'installDate']),
    );
    const decimals = await api('POST', `/properties/${propertyId}/equipment`, dispatcher, {
      type: 'chiller',
      tonnage: 120.555,
      seer: 14.25,
    });
    expect(Object.keys(decimals.json().error.fields)).toEqual(['tonnage', 'seer']);
    const old = await api('POST', `/properties/${propertyId}/equipment`, dispatcher, {
      type: 'chiller',
      installDate: '1900-01-01',
    });
    expect(old.statusCode).toBe(400);
    const warranty = await api('POST', `/properties/${propertyId}/equipment`, dispatcher, {
      type: 'heat_pump',
      installDate: '2020-01-01',
      warrantyExpires: '2019-01-01',
    });
    expect(warranty.json().error.fields.warrantyExpires).toBeTruthy();

    const item = await insertEquipment(t.db, propertyId, { installDate: '2020-01-01' });
    const patchWarranty = await api('PATCH', `/equipment/${item.id}`, dispatcher, {
      warrantyExpires: '2019-12-31',
    });
    expect(patchWarranty.statusCode).toBe(400);
    expect((await api('PATCH', `/equipment/${item.id}`, dispatcher, {})).statusCode).toBe(400);
  });

  it('deletes equipment without history and retires equipment with findings', async () => {
    const { id: customerId, propertyId } = await t.customer();
    const spare = await insertEquipment(t.db, propertyId);
    expect((await api('DELETE', `/equipment/${spare.id}`, dispatcher)).json()).toEqual({
      result: 'deleted',
    });
    expect(await t.db.select().from(equipment).where(eq(equipment.id, spare.id))).toEqual([]);

    const serviced = await insertEquipment(t.db, propertyId);
    const job = await insertJob(t.db, customerId, propertyId);
    await insertFinding(t.db, job.id, { equipmentId: serviced.id });
    expect((await api('DELETE', `/equipment/${serviced.id}`, dispatcher)).json()).toEqual({
      result: 'retired',
    });
    const [row] = await t.db.select().from(equipment).where(eq(equipment.id, serviced.id));
    expect(row!.status).toBe('retired');
  });

  it('checks permissions and existence', async () => {
    const { propertyId } = await t.customer();
    const item = await insertEquipment(t.db, propertyId);
    expect(
      (await api('POST', `/properties/${propertyId}/equipment`, undefined, unit)).statusCode,
    ).toBe(401);
    expect(
      (await api('POST', `/properties/${propertyId}/equipment`, technician, unit)).statusCode,
    ).toBe(403);
    expect((await api('GET', `/properties/${propertyId}/equipment`, technician)).statusCode).toBe(
      403,
    );
    expect((await api('GET', `/equipment/${item.id}`, technician)).statusCode).toBe(403);
    expect(
      (await api('PATCH', `/equipment/${item.id}`, technician, { name: 'x' })).statusCode,
    ).toBe(403);
    expect((await api('DELETE', `/equipment/${item.id}`, technician)).statusCode).toBe(403);
    expect((await api('GET', `/equipment/${item.id}/history`, technician)).statusCode).toBe(403);
    expect((await api('GET', `/equipment/${item.id}/history`)).statusCode).toBe(401);
    expect(
      (await api('POST', `/properties/${MISSING}/equipment`, dispatcher, unit)).statusCode,
    ).toBe(404);
    expect((await api('GET', `/equipment/${MISSING}`, dispatcher)).statusCode).toBe(404);
    expect(
      (await api('PATCH', `/equipment/${MISSING}`, dispatcher, { name: 'x' })).statusCode,
    ).toBe(404);
    expect((await api('GET', `/equipment/${MISSING}/history`, dispatcher)).statusCode).toBe(404);
  });
});

describe('GET /team/equipment/:id/history', () => {
  it('returns visits with findings, estimates, invoices and photos for the equipment, newest first', async () => {
    const { id: customerId, propertyId } = await t.customer({ displayName: 'Rivera Home' });
    const ac = await insertEquipment(t.db, propertyId, { name: 'Upstairs AC' });
    const other = await insertEquipment(t.db, propertyId, { name: 'Downstairs AC' });

    const older = await insertJob(t.db, customerId, propertyId, {
      summary: 'Maintenance',
      type: 'maintenance',
      completedAt: new Date('2026-03-01T15:00:00Z'),
    });
    const newer = await insertJob(t.db, customerId, propertyId, {
      summary: 'No cooling',
      completedAt: new Date('2026-08-01T15:00:00Z'),
    });
    const unrelated = await insertJob(t.db, customerId, propertyId, { summary: 'Thermostat' });
    const f1 = await insertFinding(t.db, older.id, { equipmentId: ac.id, overall: 'ok' });
    const f2 = await insertFinding(t.db, newer.id, {
      equipmentId: ac.id,
      visibleToCustomer: false,
    });
    await insertFinding(t.db, unrelated.id, { equipmentId: other.id });
    await insertEstimate(t.db, customerId, propertyId, { jobId: newer.id, title: 'New capacitor' });
    await insertInvoice(t.db, customerId, {
      jobId: newer.id,
      totalCents: 20000,
      amountPaidCents: 5000,
    });
    const nameplate = await insertAttachment(t.db, {
      ownerType: 'equipment',
      ownerId: ac.id,
      customerId,
      equipmentId: ac.id,
    });
    const findingPhoto = await insertAttachment(t.db, {
      ownerType: 'finding',
      ownerId: f2.id,
      customerId,
      jobId: newer.id,
    });
    await insertAttachment(t.db, {
      ownerType: 'equipment',
      ownerId: other.id,
      customerId,
      equipmentId: other.id,
    });

    const res = await api('GET', `/equipment/${ac.id}/history`, dispatcher);
    expect(res.statusCode).toBe(200);
    const history: EquipmentHistoryDto = res.json();
    expect(history.equipment.id).toBe(ac.id);
    expect(history.property).toMatchObject({ propertyId, customerId, customerName: 'Rivera Home' });
    expect(history.visits.map((v) => v.job.id)).toEqual([newer.id, older.id]);
    expect(history.visits[0]!.findings.map((f) => f.id)).toEqual([f2.id]);
    expect(history.visits[0]!.estimates).toEqual([
      expect.objectContaining({ title: 'New capacitor', status: 'sent' }),
    ]);
    expect(history.visits[0]!.invoices).toEqual([
      expect.objectContaining({ totalCents: 20000, balanceCents: 15000 }),
    ]);
    expect(history.visits[1]!.findings.map((f) => f.id)).toEqual([f1.id]);
    expect(history.attachments.map((a) => a.id).sort()).toEqual(
      [nameplate.id, findingPhoto.id].sort(),
    );
    // Staff history never carries invoice costs or storage keys.
    expect(res.body).not.toContain('costCents');
    expect(res.body).not.toContain('storageKey');
  });
});
