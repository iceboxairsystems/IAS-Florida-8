import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PORTAL_REQUESTS_PER_DAY,
  type Page,
  type PortalServiceRequestDto,
  type ServiceRequestDto,
} from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { auditLog, properties, serviceRequests } from '../../db/schema';
import { insertEquipment, insertJob, insertServiceRequest } from '../customers/test-fixtures';
import { markRequestScheduled } from './service';

let t: TestContext;
let dispatcher: TestActor;
let technician: TestActor;
let customer: { id: string; propertyId: string };
let other: { id: string; propertyId: string };
let me: TestActor;
let stranger: TestActor;

beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => {
  await t.reset();
  dispatcher = await t.staff('dispatcher');
  technician = await t.staff('technician');
  customer = await t.customer({ displayName: 'Maria Gonzalez' });
  other = await t.customer({ displayName: 'Someone Else' });
  me = await t.portalUser(customer.id, { name: 'Maria' });
  stranger = await t.portalUser(other.id);
});
afterAll(async () => t.close());

const team = (method: 'GET' | 'POST', url: string, actor?: TestActor, payload?: unknown) =>
  t.app.inject({
    method,
    url: `/api/v1/team${url}`,
    ...(actor ? { headers: actor.headers } : {}),
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
const portal = (method: 'GET' | 'POST', url: string, actor?: TestActor, payload?: unknown) =>
  t.app.inject({
    method,
    url: `/api/v1/portal${url}`,
    ...(actor ? { headers: actor.headers } : {}),
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });

describe('POST /portal/requests', () => {
  it('creates a visit request for my property and equipment', async () => {
    const ac = await insertEquipment(t.db, customer.propertyId, { name: 'Upstairs AC' });
    const res = await portal('POST', '/requests', me, {
      kind: 'repair',
      propertyId: customer.propertyId,
      equipmentId: ac.id,
      description: '  Upstairs is blowing warm air  ',
      preferredTimes: 'Weekday mornings',
    });
    expect(res.statusCode).toBe(201);
    const created: PortalServiceRequestDto = res.json();
    expect(created).toMatchObject({
      kind: 'repair',
      status: 'new',
      description: 'Upstairs is blowing warm air',
      preferredTimes: 'Weekday mornings',
      equipment: { id: ac.id, name: 'Upstairs AC' },
      jobId: null,
    });
    expect(created.property!.id).toBe(customer.propertyId);
    const [row] = await t.db
      .select()
      .from(serviceRequests)
      .where(eq(serviceRequests.id, created.id));
    expect(row).toMatchObject({ customerId: customer.id, portalUserId: me.id });
    const [entry] = await t.db
      .select()
      .from(auditLog)
      .where(
        and(eq(auditLog.entityId, created.id), eq(auditLog.action, 'service_request.created')),
      );
    expect(entry!.actorId).toBe(me.id);
    // The office sees it right away.
    const office = (
      await team('GET', '/requests?status=new', dispatcher)
    ).json() as Page<ServiceRequestDto>;
    expect(office.items.map((r) => r.id)).toEqual([created.id]);
  });

  it("refuses another customer's property or equipment (404) and archived addresses", async () => {
    const theirs = await insertEquipment(t.db, other.propertyId);
    const body = { kind: 'repair', description: 'x' };
    expect(
      (await portal('POST', '/requests', me, { ...body, propertyId: other.propertyId })).statusCode,
    ).toBe(404);
    expect(
      (
        await portal('POST', '/requests', me, {
          ...body,
          propertyId: customer.propertyId,
          equipmentId: theirs.id,
        })
      ).statusCode,
    ).toBe(404);

    const [second] = await t.db
      .insert(properties)
      .values({ customerId: customer.id, line1: '2 Second St', city: 'Miami', zip: '33130' })
      .returning();
    const elsewhere = await insertEquipment(t.db, second!.id);
    const wrongAddress = await portal('POST', '/requests', me, {
      ...body,
      propertyId: customer.propertyId,
      equipmentId: elsewhere.id,
    });
    expect(wrongAddress.statusCode).toBe(400);
    expect(wrongAddress.json().error.fields.equipmentId).toBeTruthy();

    await t.db
      .update(properties)
      .set({ archivedAt: new Date() })
      .where(eq(properties.id, second!.id));
    expect(
      (await portal('POST', '/requests', me, { ...body, propertyId: second!.id })).statusCode,
    ).toBe(404);
    expect(await t.db.select().from(serviceRequests)).toEqual([]);
  });

  it('validates input', async () => {
    const res = await portal('POST', '/requests', me, {
      kind: 'pizza',
      propertyId: 'nope',
      description: 'x'.repeat(2001),
    });
    expect(res.statusCode).toBe(400);
    expect(Object.keys(res.json().error.fields)).toEqual(
      expect.arrayContaining(['kind', 'propertyId', 'description']),
    );
    const blank = await portal('POST', '/requests', me, {
      kind: 'repair',
      propertyId: customer.propertyId,
      description: '   ',
    });
    expect(blank.statusCode).toBe(400);
  });

  it('limits how many requests a customer can send per day', async () => {
    for (let i = 0; i < PORTAL_REQUESTS_PER_DAY - 1; i++) {
      await insertServiceRequest(t.db, customer.id, { propertyId: customer.propertyId });
    }
    // Old requests don't count.
    await insertServiceRequest(t.db, customer.id, {
      createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    });
    const body = { kind: 'maintenance', propertyId: customer.propertyId, description: 'Tune-up' };
    expect((await portal('POST', '/requests', me, body)).statusCode).toBe(201);
    const limited = await portal('POST', '/requests', me, body);
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe('rate_limited');
    // Each customer has their own limit.
    expect(
      (await portal('POST', '/requests', stranger, { ...body, propertyId: other.propertyId }))
        .statusCode,
    ).toBe(201);
  });

  it('requires an approved client-app account', async () => {
    const body = { kind: 'repair', propertyId: customer.propertyId, description: 'x' };
    expect((await portal('POST', '/requests', undefined, body)).statusCode).toBe(401);
    expect((await portal('POST', '/requests', dispatcher, body)).statusCode).toBe(401);
    expect((await portal('POST', '/requests', await t.portalUser(null), body)).statusCode).toBe(
      403,
    );
  });
});

describe('GET /portal/requests', () => {
  it('lists only my requests, newest first, with pagination', async () => {
    const a = await insertServiceRequest(t.db, customer.id, {
      createdAt: new Date('2026-11-01T10:00:00Z'),
    });
    const b = await insertServiceRequest(t.db, customer.id, {
      createdAt: new Date('2026-11-02T10:00:00Z'),
      propertyId: customer.propertyId,
    });
    await insertServiceRequest(t.db, other.id, { description: 'THEIRS' });
    const res = await portal('GET', '/requests?limit=1', me);
    expect(res.statusCode).toBe(200);
    const page: Page<PortalServiceRequestDto> = res.json();
    expect(page.items.map((r) => r.id)).toEqual([b.id]);
    expect(page.items[0]!.property!.id).toBe(customer.propertyId);
    const next = (
      await portal('GET', `/requests?limit=1&cursor=${encodeURIComponent(page.nextCursor!)}`, me)
    ).json();
    expect(next.items.map((r: PortalServiceRequestDto) => r.id)).toEqual([a.id]);
    expect(next.nextCursor).toBeNull();
    expect(res.body).not.toContain('THEIRS');
    expect(res.body).not.toContain('handledById');
    expect((await portal('GET', '/requests')).statusCode).toBe(401);
    expect((await portal('GET', '/requests?limit=1000', me)).statusCode).toBe(400);
  });

  it("returns one of my requests and 404 for another customer's", async () => {
    const mine = await insertServiceRequest(t.db, customer.id);
    const theirs = await insertServiceRequest(t.db, other.id);
    expect((await portal('GET', `/requests/${mine.id}`, me)).json().id).toBe(mine.id);
    expect((await portal('GET', `/requests/${theirs.id}`, me)).statusCode).toBe(404);
    expect((await portal('GET', '/requests/bad-id', me)).statusCode).toBe(400);
  });
});

describe('POST /portal/requests/:id/cancel', () => {
  it('cancels my request while it is new', async () => {
    const mine = await insertServiceRequest(t.db, customer.id);
    const res = await portal('POST', `/requests/${mine.id}/cancel`, me);
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('canceled');
    expect((await portal('POST', `/requests/${mine.id}/cancel`, me)).statusCode).toBe(409);
  });

  it("can't cancel once the office handled it, nor another customer's request", async () => {
    const scheduled = await insertServiceRequest(t.db, customer.id, { status: 'scheduled' });
    expect((await portal('POST', `/requests/${scheduled.id}/cancel`, me)).statusCode).toBe(409);
    const theirs = await insertServiceRequest(t.db, other.id);
    expect((await portal('POST', `/requests/${theirs.id}/cancel`, me)).statusCode).toBe(404);
    const [row] = await t.db
      .select()
      .from(serviceRequests)
      .where(eq(serviceRequests.id, theirs.id));
    expect(row!.status).toBe('new');
    expect((await portal('POST', `/requests/${theirs.id}/cancel`)).statusCode).toBe(401);
  });
});

describe('team: /team/requests', () => {
  it('lists requests newest first with customer, address and equipment, filtered by status', async () => {
    const ac = await insertEquipment(t.db, customer.propertyId, { name: 'Upstairs AC' });
    const older = await insertServiceRequest(t.db, customer.id, {
      createdAt: new Date('2026-11-01T10:00:00Z'),
      propertyId: customer.propertyId,
      equipmentId: ac.id,
      portalUserId: me.id,
    });
    const newer = await insertServiceRequest(t.db, other.id, {
      createdAt: new Date('2026-11-02T10:00:00Z'),
    });
    await insertServiceRequest(t.db, other.id, { status: 'declined' });

    const res = await team('GET', '/requests?status=new', dispatcher);
    expect(res.statusCode).toBe(200);
    const page: Page<ServiceRequestDto> = res.json();
    expect(page.items.map((r) => r.id)).toEqual([newer.id, older.id]);
    expect(page.items[1]).toMatchObject({
      customer: { id: customer.id, displayName: 'Maria Gonzalez' },
      property: { propertyId: customer.propertyId },
      equipment: { id: ac.id, name: 'Upstairs AC' },
      portalUser: { id: me.id, name: 'Maria' },
    });

    const all = (await team('GET', '/requests', dispatcher)).json() as Page<ServiceRequestDto>;
    expect(all.items).toHaveLength(3);
    const byCustomer = (
      await team('GET', `/requests?customerId=${customer.id}`, dispatcher)
    ).json();
    expect(byCustomer.items.map((r: ServiceRequestDto) => r.id)).toEqual([older.id]);

    const paged = (
      await team('GET', '/requests?status=new&limit=1', dispatcher)
    ).json() as Page<ServiceRequestDto>;
    const second = (
      await team(
        'GET',
        `/requests?status=new&limit=1&cursor=${encodeURIComponent(paged.nextCursor!)}`,
        dispatcher,
      )
    ).json();
    expect([...paged.items, ...second.items].map((r: ServiceRequestDto) => r.id)).toEqual([
      newer.id,
      older.id,
    ]);

    expect((await team('GET', '/requests?status=maybe', dispatcher)).statusCode).toBe(400);
  });

  it('reads one request', async () => {
    const r = await insertServiceRequest(t.db, customer.id);
    expect((await team('GET', `/requests/${r.id}`, dispatcher)).json()).toMatchObject({
      id: r.id,
      status: 'new',
    });
    expect(
      (await team('GET', '/requests/00000000-0000-4000-8000-000000000000', dispatcher)).statusCode,
    ).toBe(404);
  });

  it('declines a new request with a reason the customer can see', async () => {
    const r = await insertServiceRequest(t.db, customer.id);
    const res = await team('POST', `/requests/${r.id}/decline`, dispatcher, {
      reason: 'Outside our service area',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      status: 'declined',
      declineReason: 'Outside our service area',
      handledById: dispatcher.id,
    });
    const mine = (await portal('GET', `/requests/${r.id}`, me)).json();
    expect(mine).toMatchObject({ status: 'declined', declineReason: 'Outside our service area' });
    expect(
      (await team('POST', `/requests/${r.id}/decline`, dispatcher, { reason: 'again' })).statusCode,
    ).toBe(409);
    expect(
      (await team('POST', `/requests/${r.id}/decline`, dispatcher, { reason: '' })).statusCode,
    ).toBe(400);
    expect(
      (
        await team('POST', '/requests/00000000-0000-4000-8000-000000000000/decline', dispatcher, {
          reason: 'x',
        })
      ).statusCode,
    ).toBe(404);
  });

  it('is for owner and dispatcher only', async () => {
    const r = await insertServiceRequest(t.db, customer.id);
    expect((await team('GET', '/requests')).statusCode).toBe(401);
    expect((await team('GET', '/requests', technician)).statusCode).toBe(403);
    expect((await team('GET', `/requests/${r.id}`, technician)).statusCode).toBe(403);
    expect(
      (await team('POST', `/requests/${r.id}/decline`, technician, { reason: 'x' })).statusCode,
    ).toBe(403);
    expect((await team('GET', '/requests', me)).statusCode).toBe(401);
    expect((await team('GET', '/requests', await t.staff('owner'))).statusCode).toBe(200);
  });
});

describe('markRequestScheduled', () => {
  it('links the job, is idempotent and refuses requests already handled', async () => {
    const r = await insertServiceRequest(t.db, customer.id, { propertyId: customer.propertyId });
    const job = await insertJob(t.db, customer.id, customer.propertyId, {
      status: 'scheduled',
      completedAt: null,
    });
    await t.db.transaction((tx) => markRequestScheduled(tx, r.id, job.id, dispatcher.id));
    const [row] = await t.db.select().from(serviceRequests).where(eq(serviceRequests.id, r.id));
    expect(row).toMatchObject({ status: 'scheduled', jobId: job.id, handledById: dispatcher.id });
    expect(row!.handledAt).toBeTruthy();

    await expect(markRequestScheduled(t.db, r.id, job.id, dispatcher.id)).resolves.toBeUndefined();
    const otherJob = await insertJob(t.db, customer.id, customer.propertyId);
    await expect(
      markRequestScheduled(t.db, r.id, otherJob.id, dispatcher.id),
    ).rejects.toMatchObject({ statusCode: 409 });
    const declined = await insertServiceRequest(t.db, customer.id, { status: 'declined' });
    await expect(
      markRequestScheduled(t.db, declined.id, job.id, dispatcher.id),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      markRequestScheduled(t.db, '00000000-0000-4000-8000-000000000000', job.id, dispatcher.id),
    ).rejects.toMatchObject({ statusCode: 404 });

    // The customer sees the visit linked to the request.
    expect((await portal('GET', `/requests/${r.id}`, me)).json()).toMatchObject({
      status: 'scheduled',
      jobId: job.id,
    });
  });
});
