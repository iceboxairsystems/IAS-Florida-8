/**
 * Technician workflow: en route -> start -> pause/resume -> complete, the
 * state machine, after-hours on start, the automatic invoice and membership
 * visit on completion, and "my jobs".
 */
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompleteJobResultDto, JobDto, MyJobsDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { jobEvents, jobs, memberships } from '../../db/schema';
import { saveSettings, getSettings } from '../../lib/settings';
import { createInvoiceForCompletedJob } from '../invoices/service';
import { recordMaintenanceVisit } from '../memberships/service';
import { notify } from '../notifications/service';
import type * as MembershipsService from '../memberships/service';
import type * as InvoicesService from '../invoices/service';
import { freezeTime, localDayInstant, seedJob, seedScheduledJob } from './test-utils';
import type * as NotificationsService from '../notifications/service';

vi.mock('../notifications/service', async (importOriginal) => ({
  ...(await importOriginal<typeof NotificationsService>()),
  notify: vi.fn(async () => undefined),
}));
vi.mock('../invoices/service', async (importOriginal) => {
  const actual = await importOriginal<typeof InvoicesService>();
  return { ...actual, createInvoiceForCompletedJob: vi.fn(async () => null) };
});
vi.mock('../memberships/service', async (importOriginal) => {
  const actual = await importOriginal<typeof MembershipsService>();
  return {
    ...actual,
    getPricingMembership: vi.fn(async () => null),
    recordMaintenanceVisit: vi.fn(async () => undefined),
  };
});

const notifyMock = vi.mocked(notify);
const invoiceMock = vi.mocked(createInvoiceForCompletedJob);
const visitMock = vi.mocked(recordMaintenanceVisit);
const API = '/api/v1/team';

let t: TestContext;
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
  vi.clearAllMocks();
  dispatcher = await t.staff('dispatcher');
  tech = await t.staff('technician', { name: 'Carlos Pérez' });
  tech2 = await t.staff('technician', { name: 'Ana Gómez' });
  customer = await t.customer({ language: 'es' });
});
afterEach(() => {
  vi.useRealTimers();
});

// "On my way" and "Start" only work on the day of the visit, so the workflow jobs are booked for today at 8 AM (Miami).
const TODAY_8AM = localDayInstant(0, 8 * 60);

function post(actor: TestActor | null, url: string, payload?: Record<string, unknown>) {
  return t.app.inject({
    method: 'POST',
    url: `${API}${url}`,
    headers: actor?.headers ?? {},
    ...(payload ? { payload } : {}),
  });
}

async function status(jobId: string) {
  const [row] = await t.db.select().from(jobs).where(eq(jobs.id, jobId));
  return row!;
}

describe('technician workflow', () => {
  it('goes en route, starts, pauses, resumes and completes, with messages and timeline', async () => {
    const job = await seedScheduledJob(t.db, customer, TODAY_8AM, [tech.id, tech2.id]);

    const enRoute = await post(tech2, `/jobs/${job.id}/en-route`, {
      latitude: 25.7617,
      longitude: -80.1918,
    });
    expect(enRoute.statusCode).toBe(200);
    expect(enRoute.json<JobDto>()).toMatchObject({
      status: 'en_route',
      enRouteAt: expect.any(String),
    });
    expect(notifyMock).toHaveBeenCalledTimes(1);
    expect(notifyMock.mock.calls[0]![1]).toMatchObject({
      key: 'tech_en_route',
      customerId: customer.id,
      vars: { technicianName: 'Ana', jobNumber: `J-${job.number}` },
    });

    const started = await post(tech2, `/jobs/${job.id}/start`);
    expect(started.json<JobDto>()).toMatchObject({
      status: 'in_progress',
      startedAt: expect.any(String),
    });

    const paused = await post(tech2, `/jobs/${job.id}/pause`, { reason: 'Getting a part' });
    expect(paused.json<JobDto>()).toMatchObject({
      status: 'in_progress',
      pausedAt: expect.any(String),
    });
    expect((await post(tech2, `/jobs/${job.id}/pause`)).statusCode).toBe(409);

    const resumed = await post(tech2, `/jobs/${job.id}/resume`);
    expect(resumed.json<JobDto>().pausedAt).toBeNull();
    expect((await post(tech2, `/jobs/${job.id}/resume`)).statusCode).toBe(409);

    const done = await post(tech2, `/jobs/${job.id}/complete`, {
      workSummary: 'Replaced the capacitor',
    });
    expect(done.statusCode).toBe(200);
    expect(done.json<CompleteJobResultDto>()).toMatchObject({
      job: {
        status: 'completed',
        workSummary: 'Replaced the capacitor',
        completedAt: expect.any(String),
      },
      invoiceId: null,
    });
    expect(invoiceMock).toHaveBeenCalledTimes(1);
    expect(invoiceMock).toHaveBeenCalledWith(expect.anything(), job.id, tech2.id);
    expect(notifyMock).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        key: 'job_completed',
        vars: expect.objectContaining({ technicianName: 'Ana' }),
      }),
    );

    const events = await t.db.select().from(jobEvents).where(eq(jobEvents.jobId, job.id));
    const byType = Object.fromEntries(events.map((e) => [e.type, e]));
    expect(Object.keys(byType).sort()).toEqual([
      'completed',
      'en_route',
      'paused',
      'resumed',
      'started',
    ]);
    expect(byType.en_route).toMatchObject({
      staffUserId: tech2.id,
      latitude: 25.7617,
      longitude: -80.1918,
    });
    expect(byType.paused!.note).toBe('Getting a part');
  });

  it('returns the invoice id the invoices module created', async () => {
    const job = await seedScheduledJob(t.db, customer, TODAY_8AM, [tech.id], {
      status: 'in_progress',
      startedAt: new Date(),
    });
    invoiceMock.mockResolvedValueOnce({ invoiceId: '11111111-1111-4111-8111-111111111111' });
    const done = await post(tech, `/jobs/${job.id}/complete`, { workSummary: 'Done' });
    expect(done.json<CompleteJobResultDto>().invoiceId).toBe(
      '11111111-1111-4111-8111-111111111111',
    );
  });

  it('completes atomically: nothing changes when invoicing fails', async () => {
    const job = await seedScheduledJob(t.db, customer, TODAY_8AM, [tech.id], {
      status: 'in_progress',
      startedAt: new Date(),
    });
    invoiceMock.mockRejectedValueOnce(new Error('boom'));
    const res = await post(tech, `/jobs/${job.id}/complete`, { workSummary: 'Done' });
    expect(res.statusCode).toBe(500);
    expect((await status(job.id)).status).toBe('in_progress');
    const events = await t.db.select().from(jobEvents).where(eq(jobEvents.jobId, job.id));
    expect(events.find((e) => e.type === 'completed')).toBeUndefined();
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it('records the membership maintenance visit only for maintenance jobs', async () => {
    const [membership] = await t.db
      .insert(memberships)
      .values({
        customerId: customer.id,
        plan: 'deep_freeze',
        status: 'active',
        priceCents: 4900,
        visitsPerYear: 2,
      })
      .returning();
    const inProgress = {
      status: 'in_progress' as const,
      startedAt: new Date(),
      membershipId: membership!.id,
    };
    const maintenance = await seedScheduledJob(t.db, customer, TODAY_8AM, [tech.id], {
      ...inProgress,
      type: 'maintenance',
    });
    const repair = await seedScheduledJob(t.db, customer, TODAY_8AM, [tech.id], {
      ...inProgress,
      type: 'service_call',
    });

    await post(tech, `/jobs/${maintenance.id}/complete`, { workSummary: 'Cleaned coils' });
    expect(visitMock).toHaveBeenCalledWith(expect.anything(), membership!.id, maintenance.id);
    visitMock.mockClear();
    await post(tech, `/jobs/${repair.id}/complete`, { workSummary: 'Replaced contactor' });
    expect(visitMock).not.toHaveBeenCalled();
  });

  it('lets the office act on any job', async () => {
    const job = await seedScheduledJob(t.db, customer, TODAY_8AM, [tech.id]);
    expect((await post(dispatcher, `/jobs/${job.id}/en-route`)).statusCode).toBe(200);
    // The customer hears the assigned technician's name, not the dispatcher's.
    expect(notifyMock.mock.calls[0]![1].vars.technicianName).toBe('Carlos');
    expect((await post(dispatcher, `/jobs/${job.id}/start`)).statusCode).toBe(200);
  });

  it('hides jobs from technicians who are not assigned (404)', async () => {
    const job = await seedScheduledJob(t.db, customer, TODAY_8AM, [tech.id]);
    for (const action of ['en-route', 'start', 'pause', 'resume']) {
      expect((await post(tech2, `/jobs/${job.id}/${action}`)).statusCode).toBe(404);
    }
    expect((await post(tech2, `/jobs/${job.id}/complete`, { workSummary: 'x' })).statusCode).toBe(
      404,
    );
    expect((await status(job.id)).status).toBe('scheduled');
  });

  it('requires a signed-in staff member and valid input', async () => {
    const job = await seedScheduledJob(t.db, customer, TODAY_8AM, [tech.id], {
      status: 'in_progress',
    });
    expect((await post(null, `/jobs/${job.id}/start`)).statusCode).toBe(401);
    expect((await post(null, `/jobs/${job.id}/complete`, { workSummary: 'x' })).statusCode).toBe(
      401,
    );
    expect((await post(tech, `/jobs/${job.id}/complete`, { workSummary: ' ' })).statusCode).toBe(
      400,
    );
    expect((await post(tech, `/jobs/${job.id}/en-route`, { latitude: 200 })).statusCode).toBe(400);
    expect((await post(tech, '/jobs/not-a-uuid/start')).statusCode).toBe(400);
    const portal = await t.portalUser(customer.id);
    expect((await post(portal, `/jobs/${job.id}/start`)).statusCode).toBe(401);
  });
});

describe('state machine', () => {
  it('refuses transitions out of order', async () => {
    const unscheduled = await seedJob(t.db, customer, {}, [tech.id]);
    for (const action of ['pause', 'resume']) {
      expect((await post(tech, `/jobs/${unscheduled.id}/${action}`)).statusCode).toBe(409);
    }
    const res = await post(tech, `/jobs/${unscheduled.id}/complete`, { workSummary: 'x' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe('This job is not scheduled yet');
    // An unscheduled job assigned to the technician can go on the way and start (a same-day walk-in).
    expect((await post(tech, `/jobs/${unscheduled.id}/en-route`)).statusCode).toBe(200);
    expect((await post(tech, `/jobs/${unscheduled.id}/start`)).statusCode).toBe(200);
    // Booked for another day: not before the day of the visit.
    const tomorrow = await seedScheduledJob(t.db, customer, localDayInstant(1, 9 * 60), [tech.id]);
    expect((await post(tech, `/jobs/${tomorrow.id}/en-route`)).statusCode).toBe(409);
    expect((await post(tech, `/jobs/${tomorrow.id}/start`)).statusCode).toBe(409);

    const scheduled = await seedScheduledJob(t.db, customer, TODAY_8AM, [tech.id]);
    const early = await post(tech, `/jobs/${scheduled.id}/complete`, { workSummary: 'x' });
    expect(early.statusCode).toBe(409);
    expect(early.json().error.message).toBe('Start the job before completing it');
    expect((await post(tech, `/jobs/${scheduled.id}/pause`)).statusCode).toBe(409);

    // Starting straight from scheduled (no en-route) is allowed.
    expect((await post(tech, `/jobs/${scheduled.id}/start`)).statusCode).toBe(200);
    expect((await post(tech, `/jobs/${scheduled.id}/en-route`)).statusCode).toBe(409);
    expect((await post(tech, `/jobs/${scheduled.id}/start`)).statusCode).toBe(409);
  });

  it('treats completed and canceled as final', async () => {
    for (const final of ['completed', 'canceled'] as const) {
      const job = await seedScheduledJob(t.db, customer, TODAY_8AM, [tech.id], { status: final });
      for (const action of ['en-route', 'start', 'pause', 'resume']) {
        expect((await post(tech, `/jobs/${job.id}/${action}`)).statusCode).toBe(409);
      }
      expect((await post(tech, `/jobs/${job.id}/complete`, { workSummary: 'x' })).statusCode).toBe(
        409,
      );
      expect((await status(job.id)).status).toBe(final);
    }
    expect(invoiceMock).not.toHaveBeenCalled();
  });

  it('completes a paused job and clears the pause', async () => {
    const job = await seedScheduledJob(t.db, customer, TODAY_8AM, [tech.id], {
      status: 'in_progress',
      startedAt: new Date(),
      pausedAt: new Date(),
    });
    const done = await post(tech, `/jobs/${job.id}/complete`, { workSummary: 'Done' });
    expect(done.json<CompleteJobResultDto>().job).toMatchObject({
      status: 'completed',
      pausedAt: null,
    });
  });

  it('needs a technician on the job before going en route', async () => {
    const job = await seedScheduledJob(t.db, customer, TODAY_8AM, []);
    const res = await post(dispatcher, `/jobs/${job.id}/en-route`);
    expect(res.statusCode).toBe(409);
    expect(notifyMock).not.toHaveBeenCalled();
  });
});

describe('after-hours on start', () => {
  it('is set when the job starts on a Saturday', async () => {
    // Saturday, November 21 2026, 10:00 AM in Miami (office open, but not regular hours).
    freezeTime('2026-11-21T15:00:00.000Z');
    const job = await seedScheduledJob(t.db, customer, '2026-11-21T14:00:00.000Z', [tech.id]);
    const res = await post(tech, `/jobs/${job.id}/start`);
    expect(res.statusCode).toBe(200);
    expect(res.json<JobDto>()).toMatchObject({
      afterHours: true,
      startedAt: '2026-11-21T15:00:00.000Z',
    });
  });

  it('is not set on a weekday morning, and follows holidays in settings', async () => {
    // Wednesday, November 18 2026, 10:00 AM local.
    freezeTime('2026-11-18T15:00:00.000Z');
    const weekday = await seedScheduledJob(t.db, customer, '2026-11-18T14:00:00.000Z', [tech.id]);
    expect((await post(tech, `/jobs/${weekday.id}/start`)).json<JobDto>().afterHours).toBe(false);

    const settings = await getSettings(t.db);
    await saveSettings(t.db, { ...settings, holidays: ['2026-11-18'] }, null);
    const holiday = await seedScheduledJob(t.db, customer, '2026-11-18T14:00:00.000Z', [tech.id]);
    expect((await post(tech, `/jobs/${holiday.id}/start`)).json<JobDto>().afterHours).toBe(true);
  });

  it('keeps the office override', async () => {
    freezeTime('2026-11-21T15:00:00.000Z');
    const job = await seedScheduledJob(t.db, customer, '2026-11-21T14:00:00.000Z', [tech.id], {
      afterHours: false,
      afterHoursOverridden: true,
    });
    expect((await post(tech, `/jobs/${job.id}/start`)).json<JobDto>().afterHours).toBe(false);
  });
});

describe('GET /my/jobs', () => {
  it('lists the technician’s jobs for a local day in window order', async () => {
    // Local day 2027-01-20 runs 05:00Z to 05:00Z next day (EST).
    const JAN_20_8AM = '2027-01-20T13:00:00.000Z';
    const late = await seedScheduledJob(t.db, customer, '2027-01-21T01:00:00.000Z', [tech.id]); // 8 PM local
    const early = await seedScheduledJob(t.db, customer, JAN_20_8AM, [tech.id, tech2.id]);
    await seedScheduledJob(t.db, customer, '2027-01-21T06:00:00.000Z', [tech.id]); // next local day
    await seedScheduledJob(t.db, customer, JAN_20_8AM, [tech2.id]); // someone else's
    // Canceled jobs of the day stay listed (last among the same window), so the technician sees the trace.
    const canceled = await seedScheduledJob(t.db, customer, JAN_20_8AM, [tech.id], { status: 'canceled' });

    const res = await t.app.inject({
      method: 'GET',
      url: `${API}/my/jobs?date=2027-01-20`,
      headers: tech.headers,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<MyJobsDto>();
    expect(body.date).toBe('2027-01-20');
    expect(body.jobs.map((j) => [j.id, j.status])).toEqual([
      [early.id, 'scheduled'],
      [canceled.id, 'canceled'],
      [late.id, 'scheduled'],
    ]);
    expect(body.jobs[0]!.technicians.map((x) => x.id)).toEqual([tech.id, tech2.id]);
  });

  it('defaults to today in Miami', async () => {
    // 11:30 PM Monday in Miami is already Tuesday in UTC.
    freezeTime('2026-11-17T04:30:00.000Z');
    const job = await seedScheduledJob(t.db, customer, '2026-11-17T01:00:00.000Z', [tech.id]);
    const res = await t.app.inject({ method: 'GET', url: `${API}/my/jobs`, headers: tech.headers });
    expect(res.json<MyJobsDto>()).toMatchObject({
      date: '2026-11-16',
      jobs: [expect.objectContaining({ id: job.id })],
    });
  });

  it('validates the date and requires sign-in', async () => {
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: `${API}/my/jobs?date=2027-13-01`,
          headers: tech.headers,
        })
      ).statusCode,
    ).toBe(400);
    expect((await t.app.inject({ method: 'GET', url: `${API}/my/jobs` })).statusCode).toBe(401);
  });
});
