/**
 * GET /team/dashboard: office numbers (owner sees money), technician view,
 * "today" computed in America/New_York.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OfficeDashboardDto, TechnicianDashboardDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { estimates, invoices, payments, portalUsers, serviceRequests } from '../../db/schema';
import { freezeTime, seedJob, seedScheduledJob } from '../jobs/test-utils';
import type * as NotificationsService from '../notifications/service';

vi.mock('../notifications/service', async (importOriginal) => ({
  ...(await importOriginal<typeof NotificationsService>()),
  notify: vi.fn(async () => undefined),
}));

const URL = '/api/v1/team/dashboard';

let t: TestContext;
let owner: TestActor;
let dispatcher: TestActor;
let tech: TestActor;
let tech2: TestActor;
let customer: { id: string; propertyId: string };

beforeAll(async () => {
  t = await setupTestApp();
});
afterAll(async () => t.close());
beforeEach(async () => {
  await t.reset();
  owner = await t.staff('owner');
  dispatcher = await t.staff('dispatcher');
  tech = await t.staff('technician', { name: 'Carlos Pérez' });
  tech2 = await t.staff('technician', { name: 'Ana Gómez' });
  customer = await t.customer({ displayName: 'María López' });
  // Wednesday, November 18 2026, 10:00 AM in Miami (EST). Local day = 05:00Z to 05:00Z.
  freezeTime('2026-11-18T15:00:00.000Z');
});
afterEach(() => {
  vi.useRealTimers();
});

const get = (actor: TestActor | null) =>
  t.app.inject({ method: 'GET', url: URL, headers: actor?.headers ?? {} });

async function seedOfficeData() {
  const today = {
    scheduled: await seedScheduledJob(t.db, customer, '2026-11-18T18:00:00.000Z', [tech.id]),
    enRoute: await seedScheduledJob(t.db, customer, '2026-11-18T15:00:00.000Z', [tech2.id], {
      status: 'en_route',
    }),
    inProgress: await seedScheduledJob(
      t.db,
      customer,
      '2026-11-18T13:00:00.000Z',
      [tech.id, tech2.id],
      { status: 'in_progress' },
    ),
    completed: await seedScheduledJob(t.db, customer, '2026-11-18T12:00:00.000Z', [tech.id], {
      status: 'completed',
    }),
    canceled: await seedScheduledJob(t.db, customer, '2026-11-18T19:00:00.000Z', [tech2.id], {
      status: 'canceled',
    }),
    // 11 PM local is still today; no technician yet.
    lateUnassigned: await seedScheduledJob(t.db, customer, '2026-11-19T04:00:00.000Z', []),
  };
  // Yesterday evening local (Nov 17, 11 PM = Nov 18 04:00Z) and tomorrow: not today.
  await seedScheduledJob(
    t.db,
    customer,
    '2026-11-18T02:00:00.000Z',
    [tech.id],
    { status: 'completed' },
    1,
  );
  await seedScheduledJob(t.db, customer, '2026-11-19T14:00:00.000Z', [tech.id]);
  const unscheduledOld = await seedJob(t.db, customer, { summary: 'Older request' });
  const unscheduledNew = await seedJob(t.db, customer, { summary: 'Newer request' });

  await t.db.insert(serviceRequests).values([
    { customerId: customer.id, kind: 'repair', description: 'AC making noise '.repeat(30) },
    { customerId: customer.id, kind: 'maintenance', description: 'Yearly tune-up' },
    { customerId: customer.id, kind: 'repair', description: 'Handled', status: 'scheduled' },
  ]);

  await t.portalUser(null, { name: 'Pending Person' });
  await t.portalUser(null, { name: 'Deleted Person', deletedAt: new Date() });
  await t.portalUser(customer.id);

  const base = { customerId: customer.id, propertyId: customer.propertyId };
  await t.db.insert(estimates).values([
    {
      ...base,
      title: 'Replace compressor',
      status: 'sent',
      sentAt: new Date('2026-11-10T15:00:00Z'),
    },
    {
      ...base,
      title: 'New air handler',
      status: 'viewed',
      sentAt: new Date('2026-11-12T15:00:00Z'),
    },
    { ...base, title: 'Draft', status: 'draft' },
    { ...base, title: 'Approved', status: 'approved' },
  ]);

  await t.db.insert(invoices).values([
    { customerId: customer.id, status: 'open', totalCents: 10_000, amountPaidCents: 0 },
    {
      customerId: customer.id,
      status: 'partially_paid',
      totalCents: 20_000,
      amountPaidCents: 5_000,
    },
    { customerId: customer.id, status: 'paid', totalCents: 30_000, amountPaidCents: 30_000 },
    { customerId: customer.id, status: 'draft', totalCents: 40_000 },
    { customerId: customer.id, status: 'void', totalCents: 50_000 },
  ]);

  await t.db.insert(payments).values([
    // Today (9:00 AM local).
    {
      customerId: customer.id,
      method: 'card',
      status: 'succeeded',
      amountCents: 5_000,
      receivedAt: new Date('2026-11-18T14:00:00Z'),
    },
    // Earlier this month, partly refunded.
    {
      customerId: customer.id,
      method: 'cash',
      status: 'succeeded',
      amountCents: 3_000,
      refundedCents: 1_000,
      receivedAt: new Date('2026-11-02T15:00:00Z'),
    },
    // Oct 31, 11 PM local: last month although it is November in UTC.
    {
      customerId: customer.id,
      method: 'card',
      status: 'succeeded',
      amountCents: 9_999,
      receivedAt: new Date('2026-11-01T03:00:00Z'),
    },
    // Failed today: not collected.
    {
      customerId: customer.id,
      method: 'card',
      status: 'failed',
      amountCents: 7_777,
      receivedAt: new Date('2026-11-18T14:00:00Z'),
    },
  ]);

  return { today, unscheduledOld, unscheduledNew };
}

describe('GET /dashboard (office)', () => {
  it('summarizes the day for the owner, including money collected', async () => {
    const { today, unscheduledOld, unscheduledNew } = await seedOfficeData();
    const res = await get(owner);
    expect(res.statusCode).toBe(200);
    const body = res.json<OfficeDashboardDto>();
    expect(body).toMatchObject({
      kind: 'office',
      date: '2026-11-18',
      timezone: 'America/New_York',
    });

    expect(body.today.total).toBe(6);
    const groups = Object.fromEntries(
      body.today.groups.map((g) => [g.status, g.jobs.map((j) => j.id)]),
    );
    expect(body.today.groups.map((g) => g.status)).toEqual([
      'in_progress',
      'en_route',
      'scheduled',
      'completed',
      'canceled',
    ]);
    expect(groups).toEqual({
      in_progress: [today.inProgress.id],
      en_route: [today.enRoute.id],
      scheduled: [today.scheduled.id, today.lateUnassigned.id],
      completed: [today.completed.id],
      canceled: [today.canceled.id],
    });
    const inProgress = body.today.groups[0]!.jobs[0]!;
    expect(inProgress.technicians.map((x) => x.id)).toEqual([tech.id, tech2.id]);
    expect(inProgress.customer.displayName).toBe('María López');

    expect(body.unscheduled).toEqual({
      count: 2,
      jobs: [
        expect.objectContaining({ id: unscheduledOld.id }),
        expect.objectContaining({ id: unscheduledNew.id }),
      ],
    });
    expect(body.unassigned).toEqual({
      count: 1,
      jobs: [expect.objectContaining({ id: today.lateUnassigned.id })],
    });

    expect(body.serviceRequests.newCount).toBe(2);
    expect(body.serviceRequests.latest).toHaveLength(2);
    expect(
      body.serviceRequests.latest.every(
        (r) => r.description.length <= 200 && r.customerName === 'María López',
      ),
    ).toBe(true);

    expect(body.pendingRegistrations).toEqual({
      count: 1,
      latest: [expect.objectContaining({ name: 'Pending Person' })],
    });

    expect(body.estimatesAwaitingCustomer.count).toBe(2);
    expect(body.estimatesAwaitingCustomer.latest.map((e) => e.title)).toEqual([
      'New air handler',
      'Replace compressor',
    ]);
    expect(body.estimatesAwaitingCustomer.latest[0]).toMatchObject({
      status: 'viewed',
      displayNumber: expect.stringMatching(/^E-\d+$/),
      customerName: 'María López',
    });

    expect(body.unpaidInvoices).toEqual({ count: 2, balanceCents: 25_000 });
    expect(body.payments).toEqual({ collectedTodayCents: 5_000, collectedThisMonthCents: 7_000 });
  });

  it('hides money collected from the dispatcher', async () => {
    await seedOfficeData();
    const body = (await get(dispatcher)).json<OfficeDashboardDto>();
    expect(body.kind).toBe('office');
    expect(body.payments).toBeNull();
    expect(body.unpaidInvoices.count).toBe(2);
  });

  it('works on an empty database', async () => {
    const body = (await get(owner)).json<OfficeDashboardDto>();
    expect(body.today).toEqual({
      total: 0,
      groups: ['in_progress', 'en_route', 'scheduled', 'completed', 'canceled'].map((status) => ({
        status,
        jobs: [],
      })),
    });
    expect(body.unpaidInvoices).toEqual({ count: 0, balanceCents: 0 });
    expect(body.payments).toEqual({ collectedTodayCents: 0, collectedThisMonthCents: 0 });
    expect(await t.db.select().from(portalUsers)).toHaveLength(0);
  });

  it('requires sign-in', async () => {
    expect((await get(null)).statusCode).toBe(401);
    const portal = await t.portalUser(customer.id);
    expect((await get(portal)).statusCode).toBe(401);
  });
});

describe('GET /dashboard (technician)', () => {
  it('shows only the technician’s jobs today and the next one to go to', async () => {
    const done = await seedScheduledJob(t.db, customer, '2026-11-18T12:00:00.000Z', [tech.id], {
      status: 'completed',
    });
    const afternoon = await seedScheduledJob(t.db, customer, '2026-11-18T18:00:00.000Z', [tech.id]);
    await seedScheduledJob(t.db, customer, '2026-11-18T16:00:00.000Z', [tech2.id]);
    await seedScheduledJob(t.db, customer, '2026-11-19T14:00:00.000Z', [tech.id]);

    const res = await get(tech);
    expect(res.statusCode).toBe(200);
    const body = res.json<TechnicianDashboardDto>();
    expect(body).toMatchObject({ kind: 'technician', date: '2026-11-18' });
    expect(body.todayJobs.map((j) => j.id)).toEqual([done.id, afternoon.id]);
    expect(body.nextJob?.id).toBe(afternoon.id);
    expect(res.body).not.toContain('unpaidInvoices');
    expect(res.body).not.toContain('collectedTodayCents');
  });

  it('puts the job under way first, and looks past today when the day is done', async () => {
    const enRoute = await seedScheduledJob(t.db, customer, '2026-11-18T18:00:00.000Z', [tech.id], {
      status: 'en_route',
    });
    await seedScheduledJob(t.db, customer, '2026-11-18T13:00:00.000Z', [tech.id]);
    expect((await get(tech)).json<TechnicianDashboardDto>().nextJob?.id).toBe(enRoute.id);

    const tomorrow = await seedScheduledJob(t.db, customer, '2026-11-19T14:00:00.000Z', [tech2.id]);
    const body = (await get(tech2)).json<TechnicianDashboardDto>();
    expect(body.todayJobs).toEqual([]);
    expect(body.nextJob?.id).toBe(tomorrow.id);
  });
});
