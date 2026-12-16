/**
 * Office side of jobs: create, list, detail, edit, schedule (with overlap
 * warnings), cancel, technicians, conflict check, calendar and timeline.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CalendarDto,
  JobDetailDto,
  JobDto,
  JobEventDto,
  JobSummaryDto,
  Page,
  ScheduleResultDto,
} from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import {
  auditLog,
  customers,
  estimates,
  jobAssignments,
  jobEvents,
  jobs,
  memberships,
  properties,
  serviceRequests,
  staffUsers,
} from '../../db/schema';
import { notify } from '../notifications/service';
import type * as MembershipsService from '../memberships/service';
import { getPricingMembership } from '../memberships/service';
import { seedEquipment, seedJob, seedScheduledJob } from './test-utils';
import type * as NotificationsService from '../notifications/service';

vi.mock('../notifications/service', async (importOriginal) => ({
  ...(await importOriginal<typeof NotificationsService>()),
  notify: vi.fn(async () => undefined),
}));
vi.mock('../memberships/service', async (importOriginal) => {
  const actual = await importOriginal<typeof MembershipsService>();
  return {
    ...actual,
    getPricingMembership: vi.fn(async () => null),
    recordMaintenanceVisit: vi.fn(async () => undefined),
  };
});

const notifyMock = vi.mocked(notify);
const API = '/api/v1/team';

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
  vi.clearAllMocks();
  owner = await t.staff('owner');
  dispatcher = await t.staff('dispatcher');
  tech = await t.staff('technician', { name: 'Carlos Pérez' });
  tech2 = await t.staff('technician', { name: 'Ana Gómez' });
  customer = await t.customer({ language: 'es', firstName: 'María', displayName: 'María López' });
});

const at = (iso: string) => new Date(iso).toISOString();
// Wednesday, January 20 2027 (EST, UTC-5): 13:00Z = 8:00 AM local.
const WED_8AM = '2027-01-20T13:00:00.000Z';
const WED_10AM = '2027-01-20T15:00:00.000Z';
const WED_11AM = '2027-01-20T16:00:00.000Z';
const WED_12PM = '2027-01-20T17:00:00.000Z';

function inject(
  actor: TestActor | null,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  payload?: unknown,
) {
  return t.app.inject({
    method,
    url: `${API}${url}`,
    headers: actor?.headers ?? {},
    ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}),
  });
}

describe('POST /jobs', () => {
  it('creates an unscheduled job with defaults by type', async () => {
    const res = await inject(dispatcher, 'POST', '/jobs', {
      customerId: customer.id,
      propertyId: customer.propertyId,
      type: 'service_call',
      summary: '  No cooling upstairs  ',
      internalNotes: 'Dog in the yard',
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<ScheduleResultDto>();
    expect(body.job).toMatchObject({
      status: 'unscheduled',
      summary: 'No cooling upstairs',
      displayNumber: 'J-1001',
      diagnosticVisit: true,
      emergency: false,
      estimatedMinutes: 60,
      window: null,
      technicians: [],
      internalNotes: 'Dog in the yard',
    });
    expect(body.conflicts).toEqual([]);
    expect(notifyMock).not.toHaveBeenCalled();
    const events = await t.db.select().from(jobEvents).where(eq(jobEvents.jobId, body.job.id));
    expect(events.map((e) => e.type)).toEqual(['created']);
  });

  it('defaults emergency and diagnostic flags from the type', async () => {
    const emergency = await inject(dispatcher, 'POST', '/jobs', {
      customerId: customer.id,
      propertyId: customer.propertyId,
      type: 'emergency',
      summary: 'Water leaking from ceiling',
    });
    expect(emergency.json<ScheduleResultDto>().job).toMatchObject({
      emergency: true,
      diagnosticVisit: true,
    });
    const maintenance = await inject(dispatcher, 'POST', '/jobs', {
      customerId: customer.id,
      propertyId: customer.propertyId,
      type: 'maintenance',
      summary: 'Deep Freeze visit',
    });
    expect(maintenance.json<ScheduleResultDto>().job).toMatchObject({
      emergency: false,
      diagnosticVisit: false,
    });
  });

  it('schedules with technicians, the first as lead, and tells the customer in their language', async () => {
    const res = await inject(owner, 'POST', '/jobs', {
      customerId: customer.id,
      propertyId: customer.propertyId,
      type: 'service_call',
      summary: 'No cooling',
      window: { start: WED_8AM, end: WED_10AM },
      technicianIds: [tech.id, tech2.id],
    });
    expect(res.statusCode).toBe(201);
    const { job, warnings } = res.json<ScheduleResultDto>();
    expect(job.status).toBe('scheduled');
    expect(job.window).toEqual({ start: at(WED_8AM), end: at(WED_10AM) });
    expect(job.technicians.map((x) => [x.id, x.isLead])).toEqual([
      [tech.id, true],
      [tech2.id, false],
    ]);
    expect(job.technicians[0]!.firstName).toBe('Carlos');
    expect(warnings).toEqual([]);
    expect(notifyMock).toHaveBeenCalledTimes(1);
    const input = notifyMock.mock.calls[0]![1];
    expect(input).toMatchObject({
      key: 'job_scheduled',
      customerId: customer.id,
      related: { type: 'job', id: job.id },
      vars: { jobNumber: 'J-1001', customerName: 'María' },
    });
    // Spanish formatting in New York time.
    expect(String(input.vars.date)).toMatch(/miércoles/i);
    expect(String(input.vars.window)).toMatch(/8:00/);
    const events = await t.db.select().from(jobEvents).where(eq(jobEvents.jobId, job.id));
    expect(events.map((e) => e.type).sort()).toEqual([
      'assigned',
      'assigned',
      'created',
      'scheduled',
    ]);
  });

  it('warns (without blocking) about after-hours and late emergencies', async () => {
    const res = await inject(dispatcher, 'POST', '/jobs', {
      customerId: customer.id,
      propertyId: customer.propertyId,
      type: 'emergency',
      summary: 'No cooling, elderly resident',
      // Wednesday 10:30 PM local: after hours and after emergency dispatch closes.
      window: { start: '2027-01-21T03:30:00.000Z', end: '2027-01-21T04:30:00.000Z' },
    });
    expect(res.statusCode).toBe(201);
    const codes = res.json<ScheduleResultDto>().warnings.map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(['after_hours', 'outside_emergency_dispatch']));
  });

  it('links and closes the visit request it answers', async () => {
    const [request] = await t.db
      .insert(serviceRequests)
      .values({ customerId: customer.id, kind: 'repair', description: 'AC blowing warm air' })
      .returning();
    const res = await inject(dispatcher, 'POST', '/jobs', {
      customerId: customer.id,
      propertyId: customer.propertyId,
      type: 'service_call',
      summary: 'AC blowing warm air',
      serviceRequestId: request!.id,
    });
    expect(res.statusCode).toBe(201);
    const jobId = res.json<ScheduleResultDto>().job.id;
    const [after] = await t.db
      .select()
      .from(serviceRequests)
      .where(eq(serviceRequests.id, request!.id));
    expect(after).toMatchObject({ status: 'scheduled', jobId, handledById: dispatcher.id });

    const again = await inject(dispatcher, 'POST', '/jobs', {
      customerId: customer.id,
      propertyId: customer.propertyId,
      type: 'service_call',
      summary: 'Duplicate',
      serviceRequestId: request!.id,
    });
    expect(again.statusCode).toBe(409);
  });

  it('rejects an address, request or membership of another customer', async () => {
    const other = await t.customer();
    const base = { customerId: customer.id, type: 'service_call', summary: 'x' };
    const wrongProperty = await inject(dispatcher, 'POST', '/jobs', {
      ...base,
      propertyId: other.propertyId,
    });
    expect(wrongProperty.statusCode).toBe(400);
    expect(wrongProperty.json().error.fields.propertyId).toBeDefined();

    const [request] = await t.db
      .insert(serviceRequests)
      .values({ customerId: other.id, kind: 'repair', description: 'x' })
      .returning();
    const wrongRequest = await inject(dispatcher, 'POST', '/jobs', {
      ...base,
      propertyId: customer.propertyId,
      serviceRequestId: request!.id,
    });
    expect(wrongRequest.statusCode).toBe(400);

    const [membership] = await t.db
      .insert(memberships)
      .values({ customerId: other.id, plan: 'deep_freeze', priceCents: 4900, visitsPerYear: 2 })
      .returning();
    const wrongMembership = await inject(dispatcher, 'POST', '/jobs', {
      ...base,
      propertyId: customer.propertyId,
      membershipId: membership!.id,
    });
    expect(wrongMembership.statusCode).toBe(400);
    expect(await t.db.select().from(jobs)).toHaveLength(0);
  });

  it('rejects archived customers, unknown customers and inactive technicians', async () => {
    await t.db.update(customers).set({ status: 'archived' }).where(eq(customers.id, customer.id));
    const archived = await inject(dispatcher, 'POST', '/jobs', {
      customerId: customer.id,
      propertyId: customer.propertyId,
      type: 'service_call',
      summary: 'x',
    });
    expect(archived.statusCode).toBe(409);

    const unknown = await inject(dispatcher, 'POST', '/jobs', {
      customerId: '00000000-0000-4000-8000-000000000000',
      propertyId: customer.propertyId,
      type: 'service_call',
      summary: 'x',
    });
    expect(unknown.statusCode).toBe(404);

    const active = await t.customer();
    await t.db.update(staffUsers).set({ active: false }).where(eq(staffUsers.id, tech2.id));
    const inactive = await inject(dispatcher, 'POST', '/jobs', {
      customerId: active.id,
      propertyId: active.propertyId,
      type: 'service_call',
      summary: 'x',
      technicianIds: [tech2.id],
    });
    expect(inactive.statusCode).toBe(400);
    expect(inactive.json().error.fields.technicianIds).toBeDefined();
  });

  it('validates input', async () => {
    const res = await inject(dispatcher, 'POST', '/jobs', {
      customerId: 'nope',
      propertyId: customer.propertyId,
      type: 'magic',
      summary: '',
      window: { start: WED_10AM, end: WED_8AM },
      technicianIds: [tech.id, tech.id],
    });
    expect(res.statusCode).toBe(400);
    const fields = res.json().error.fields;
    expect(Object.keys(fields)).toEqual(
      expect.arrayContaining(['customerId', 'type', 'summary', 'window.end', 'technicianIds']),
    );
  });

  it('requires a signed-in office user', async () => {
    const body = {
      customerId: customer.id,
      propertyId: customer.propertyId,
      type: 'service_call',
      summary: 'x',
    };
    expect((await inject(null, 'POST', '/jobs', body)).statusCode).toBe(401);
    expect((await inject(tech, 'POST', '/jobs', body)).statusCode).toBe(403);
  });
});

describe('schedule conflicts', () => {
  it('answers 409 with the overlapping jobs, and books with force', async () => {
    const busy = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]); // 8–10
    const other = await t.customer();
    const body = {
      customerId: other.id,
      propertyId: other.propertyId,
      type: 'service_call',
      summary: 'Overlapping visit',
      window: { start: '2027-01-20T14:00:00.000Z', end: WED_11AM }, // 9–11
      technicianIds: [tech.id, tech2.id],
    };
    const res = await inject(dispatcher, 'POST', '/jobs', body);
    expect(res.statusCode).toBe(409);
    const err = res.json();
    expect(err.error.code).toBe('conflict');
    expect(err.error.fields.technicianIds[0]).toContain('Carlos Pérez already has J-');
    expect(err.conflicts).toEqual([
      expect.objectContaining({
        technicianId: tech.id,
        technicianName: 'Carlos Pérez',
        jobId: busy.id,
        displayNumber: `J-${busy.number}`,
        start: at(WED_8AM),
        end: at(WED_10AM),
      }),
    ]);
    expect(await t.db.select().from(jobs)).toHaveLength(1);
    expect(notifyMock).not.toHaveBeenCalled();

    const forced = await inject(dispatcher, 'POST', '/jobs', { ...body, force: true });
    expect(forced.statusCode).toBe(201);
    expect(forced.json<ScheduleResultDto>().conflicts).toHaveLength(1);
  });

  it('does not flag back-to-back windows', async () => {
    await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]); // 8–10
    const res = await inject(dispatcher, 'POST', '/jobs', {
      customerId: customer.id,
      propertyId: customer.propertyId,
      type: 'service_call',
      summary: 'Next visit',
      window: { start: WED_10AM, end: WED_12PM },
      technicianIds: [tech.id],
    });
    expect(res.statusCode).toBe(201);
    expect(res.json<ScheduleResultDto>().conflicts).toEqual([]);
  });

  it('extends a short window by the estimated time on site', async () => {
    // Window 8:00–8:30 but 3 hours of work: busy until 11:00.
    await seedScheduledJob(t.db, customer, WED_8AM, [tech.id], { estimatedMinutes: 180 }, 0.5);
    const res = await inject(
      dispatcher,
      'GET',
      `/schedule/conflicts?start=${WED_10AM}&end=${WED_12PM}&technicianIds=${tech.id}`,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json().conflicts).toEqual([
      expect.objectContaining({ technicianId: tech.id, end: at(WED_11AM) }),
    ]);
  });

  it('checks every technician and ignores canceled, completed and other technicians’ jobs', async () => {
    await seedScheduledJob(t.db, customer, WED_8AM, [tech2.id]);
    await seedScheduledJob(t.db, customer, WED_8AM, [tech.id], { status: 'canceled' });
    await seedScheduledJob(t.db, customer, WED_8AM, [tech.id], { status: 'completed' });
    const res = await inject(
      dispatcher,
      'GET',
      `/schedule/conflicts?start=${WED_8AM}&end=${WED_10AM}&technicianIds=${tech.id},${tech2.id}`,
    );
    expect(res.json().conflicts.map((c: { technicianId: string }) => c.technicianId)).toEqual([
      tech2.id,
    ]);

    const onlyTech = await inject(
      dispatcher,
      'GET',
      `/schedule/conflicts?start=${WED_8AM}&end=${WED_10AM}&technicianIds=${tech.id}`,
    );
    expect(onlyTech.json().conflicts).toEqual([]);
  });

  it('flags several technicians at once and excludes the job being rescheduled', async () => {
    const a = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    await seedScheduledJob(t.db, customer, '2027-01-20T14:00:00.000Z', [tech2.id]);
    const res = await inject(
      dispatcher,
      'GET',
      `/schedule/conflicts?start=${WED_8AM}&end=${WED_11AM}&technicianIds=${tech.id},${tech2.id}&jobId=${a.id}`,
    );
    expect(res.json().conflicts.map((c: { technicianId: string }) => c.technicianId)).toEqual([
      tech2.id,
    ]);
  });

  it('validates the conflict check and keeps it to the office', async () => {
    expect(
      (
        await inject(
          dispatcher,
          'GET',
          `/schedule/conflicts?start=${WED_10AM}&end=${WED_8AM}&technicianIds=${tech.id}`,
        )
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await inject(
          tech,
          'GET',
          `/schedule/conflicts?start=${WED_8AM}&end=${WED_10AM}&technicianIds=${tech.id}`,
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await inject(
          null,
          'GET',
          `/schedule/conflicts?start=${WED_8AM}&end=${WED_10AM}&technicianIds=${tech.id}`,
        )
      ).statusCode,
    ).toBe(401);
  });
});

describe('GET /jobs', () => {
  it('lists with filters and cursor pagination', async () => {
    const other = await t.customer({ displayName: 'Brickell Towers' });
    const j1 = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id], {
      summary: 'Leaking drain',
    });
    const j2 = await seedScheduledJob(t.db, customer, '2027-01-21T13:00:00.000Z', [tech2.id], {
      summary: 'Thermostat',
    });
    const j3 = await seedScheduledJob(t.db, other, '2027-01-22T13:00:00.000Z', [tech.id], {
      status: 'completed',
    });
    const j4 = await seedJob(t.db, other, { summary: 'Install quote' });

    const all = await inject(dispatcher, 'GET', '/jobs?limit=2');
    expect(all.statusCode).toBe(200);
    const page1 = all.json<Page<JobSummaryDto>>();
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).toBeTruthy();
    const page2 = (
      await inject(dispatcher, 'GET', `/jobs?limit=2&cursor=${page1.nextCursor}`)
    ).json<Page<JobSummaryDto>>();
    expect(page2.nextCursor).toBeNull();
    const ids = [...page1.items, ...page2.items].map((j) => j.id);
    expect(new Set(ids).size).toBe(4);
    expect(ids).toEqual(expect.arrayContaining([j1.id, j2.id, j3.id, j4.id]));

    const byTech = (await inject(dispatcher, 'GET', `/jobs?technicianId=${tech.id}`)).json<
      Page<JobSummaryDto>
    >();
    expect(byTech.items.map((j) => j.id).sort()).toEqual([j1.id, j3.id].sort());

    const byStatus = (await inject(dispatcher, 'GET', '/jobs?status=unscheduled,completed')).json<
      Page<JobSummaryDto>
    >();
    expect(byStatus.items.map((j) => j.id).sort()).toEqual([j3.id, j4.id].sort());

    const byRange = (
      await inject(
        dispatcher,
        'GET',
        `/jobs?from=2027-01-21T05:00:00.000Z&to=2027-01-22T05:00:00.000Z`,
      )
    ).json<Page<JobSummaryDto>>();
    expect(byRange.items.map((j) => j.id)).toEqual([j2.id]);

    const byCustomer = (await inject(dispatcher, 'GET', `/jobs?customerId=${other.id}`)).json<
      Page<JobSummaryDto>
    >();
    expect(byCustomer.items.map((j) => j.id).sort()).toEqual([j3.id, j4.id].sort());

    const byNumber = (await inject(dispatcher, 'GET', `/jobs?q=J-${j2.number}`)).json<
      Page<JobSummaryDto>
    >();
    expect(byNumber.items.map((j) => j.id)).toEqual([j2.id]);
    const byText = (await inject(dispatcher, 'GET', '/jobs?q=brickell')).json<
      Page<JobSummaryDto>
    >();
    expect(byText.items).toHaveLength(2);

    const item = page1.items.find((j) => j.id === j1.id) ?? page2.items.find((j) => j.id === j1.id);
    expect(item).toMatchObject({
      customer: { id: customer.id, displayName: 'María López' },
      property: { id: customer.propertyId, city: 'Miami' },
      technicians: [expect.objectContaining({ id: tech.id, isLead: true })],
    });
    expect(item).not.toHaveProperty('internalNotes');
  });

  it('validates filters and is office only', async () => {
    expect((await inject(dispatcher, 'GET', '/jobs?status=bogus')).statusCode).toBe(400);
    expect((await inject(dispatcher, 'GET', '/jobs?cursor=garbage')).statusCode).toBe(400);
    expect((await inject(tech, 'GET', '/jobs')).statusCode).toBe(403);
    expect((await inject(null, 'GET', '/jobs')).statusCode).toBe(401);
  });
});

describe('GET /jobs/:id', () => {
  it('gives the assigned technician everything needed on site', async () => {
    await t.db
      .update(properties)
      .set({ accessNotes: 'Gate code 1234' })
      .where(eq(properties.id, customer.propertyId));
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id], {
      internalNotes: 'Check old repair',
    });
    const unit = await seedEquipment(t.db, customer.propertyId, {
      tonnage: 3,
      refrigerant: 'R-410A',
    });
    await t.db.insert(estimates).values([
      {
        customerId: customer.id,
        propertyId: customer.propertyId,
        jobId: job.id,
        title: 'Replace capacitor',
        status: 'sent',
      },
      {
        customerId: customer.id,
        propertyId: customer.propertyId,
        jobId: job.id,
        title: 'Old',
        status: 'void',
      },
    ]);
    vi.mocked(getPricingMembership).mockResolvedValueOnce({
      plan: 'deep_freeze',
      status: 'active',
      startedAt: new Date('2026-01-01T00:00:00Z'),
    });

    const res = await inject(tech, 'GET', `/jobs/${job.id}`);
    expect(res.statusCode).toBe(200);
    const detail = res.json<JobDetailDto>();
    expect(detail).toMatchObject({
      id: job.id,
      internalNotes: 'Check old repair',
      customer: {
        id: customer.id,
        displayName: 'María López',
        language: 'es',
        phone: expect.any(String),
      },
      property: { id: customer.propertyId, accessNotes: 'Gate code 1234' },
      equipment: [expect.objectContaining({ id: unit.id, tonnage: 3, refrigerant: 'R-410A' })],
      membership: { plan: 'deep_freeze', status: 'active' },
      // Every estimate of the job, open ones first; closed ones keep their status visible.
      estimates: [
        expect.objectContaining({
          title: 'Replace capacitor',
          status: 'sent',
          displayNumber: expect.stringMatching(/^E-/),
        }),
        expect.objectContaining({ title: 'Old', status: 'void' }),
      ],
      findings: [],
      photos: [],
    });
    expect(vi.mocked(getPricingMembership)).toHaveBeenCalledWith(
      expect.anything(),
      customer.id,
      expect.any(Date),
    );
  });

  it('hides jobs from technicians who are not assigned (404) but not from the office', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    expect((await inject(tech2, 'GET', `/jobs/${job.id}`)).statusCode).toBe(404);
    expect((await inject(dispatcher, 'GET', `/jobs/${job.id}`)).statusCode).toBe(200);
    expect((await inject(owner, 'GET', `/jobs/${job.id}`)).statusCode).toBe(200);
    expect((await inject(dispatcher, 'GET', '/jobs/not-a-uuid')).statusCode).toBe(400);
    expect(
      (await inject(dispatcher, 'GET', '/jobs/00000000-0000-4000-8000-000000000000')).statusCode,
    ).toBe(404);
    expect((await inject(null, 'GET', `/jobs/${job.id}`)).statusCode).toBe(401);
  });
});

describe('PATCH /jobs/:id', () => {
  it('edits details and audits the after-hours override', async () => {
    const job = await seedJob(t.db, customer);
    const res = await inject(dispatcher, 'PATCH', `/jobs/${job.id}`, {
      summary: 'Updated',
      description: 'Unit in attic',
      internalNotes: 'Bring ladder',
      afterHours: true,
      emergency: true,
      estimatedMinutes: 90,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<JobDto>()).toMatchObject({
      summary: 'Updated',
      description: 'Unit in attic',
      internalNotes: 'Bring ladder',
      afterHours: true,
      afterHoursOverridden: true,
      emergency: true,
      estimatedMinutes: 90,
    });
    const entries = await t.db.select().from(auditLog).where(eq(auditLog.entityId, job.id));
    expect(entries.map((e) => e.action).sort()).toEqual([
      'job.after_hours_overridden',
      'job.pricing_flags_changed',
    ]);
    expect(entries.find((e) => e.action === 'job.after_hours_overridden')).toMatchObject({
      actorId: dispatcher.id,
      metadata: { from: false, to: true },
    });

    const cleared = await inject(dispatcher, 'PATCH', `/jobs/${job.id}`, { description: '' });
    expect(cleared.json<JobDto>().description).toBeNull();
  });

  it('only allows internal notes on closed jobs, and checks the new address', async () => {
    const done = await seedJob(t.db, customer, { status: 'completed' });
    expect(
      (await inject(dispatcher, 'PATCH', `/jobs/${done.id}`, { summary: 'x' })).statusCode,
    ).toBe(409);
    expect(
      (await inject(dispatcher, 'PATCH', `/jobs/${done.id}`, { internalNotes: 'Paid cash' }))
        .statusCode,
    ).toBe(200);

    const open = await seedJob(t.db, customer);
    const other = await t.customer();
    expect(
      (await inject(dispatcher, 'PATCH', `/jobs/${open.id}`, { propertyId: other.propertyId }))
        .statusCode,
    ).toBe(400);
    const [second] = await t.db
      .insert(properties)
      .values({ customerId: customer.id, line1: '2 Rental St', city: 'Doral', zip: '33172' })
      .returning();
    const moved = await inject(dispatcher, 'PATCH', `/jobs/${open.id}`, { propertyId: second!.id });
    expect(moved.json<JobDto>().propertyId).toBe(second!.id);
  });

  it('validates and guards', async () => {
    const job = await seedJob(t.db, customer);
    expect((await inject(dispatcher, 'PATCH', `/jobs/${job.id}`, {})).statusCode).toBe(400);
    expect(
      (await inject(dispatcher, 'PATCH', `/jobs/${job.id}`, { estimatedMinutes: 5 })).statusCode,
    ).toBe(400);
    expect((await inject(tech, 'PATCH', `/jobs/${job.id}`, { summary: 'x' })).statusCode).toBe(403);
    expect((await inject(null, 'PATCH', `/jobs/${job.id}`, { summary: 'x' })).statusCode).toBe(401);
  });
});

describe('POST /jobs/:id/schedule', () => {
  it('schedules, reschedules and only messages the customer when the time changes', async () => {
    const job = await seedJob(t.db, customer);
    const first = await inject(dispatcher, 'POST', `/jobs/${job.id}/schedule`, {
      start: WED_8AM,
      end: WED_10AM,
      technicianIds: [tech.id],
    });
    expect(first.statusCode).toBe(200);
    expect(first.json<ScheduleResultDto>().job).toMatchObject({
      status: 'scheduled',
      window: { start: at(WED_8AM) },
    });
    expect(notifyMock).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ key: 'job_scheduled' }),
    );

    // Same time, add a technician: no customer message.
    notifyMock.mockClear();
    const sameTime = await inject(dispatcher, 'POST', `/jobs/${job.id}/schedule`, {
      start: WED_8AM,
      end: WED_10AM,
      technicianIds: [tech2.id, tech.id],
    });
    expect(sameTime.json<ScheduleResultDto>().job.technicians).toEqual([
      expect.objectContaining({ id: tech.id, isLead: true }),
      expect.objectContaining({ id: tech2.id, isLead: false }),
    ]);
    expect(notifyMock).not.toHaveBeenCalled();

    // New time, technician removed.
    const moved = await inject(dispatcher, 'POST', `/jobs/${job.id}/schedule`, {
      start: WED_10AM,
      end: WED_12PM,
      technicianIds: [tech2.id],
    });
    expect(moved.json<ScheduleResultDto>().job.technicians).toEqual([
      expect.objectContaining({ id: tech2.id, isLead: true }),
    ]);
    expect(notifyMock).toHaveBeenCalledTimes(1);
    expect(notifyMock.mock.calls[0]![1]).toMatchObject({
      key: 'job_rescheduled',
      customerId: customer.id,
    });

    const events = await t.db.select().from(jobEvents).where(eq(jobEvents.jobId, job.id));
    expect(events.map((e) => e.type).sort()).toEqual([
      'assigned',
      'assigned',
      'rescheduled',
      'scheduled',
      'unassigned',
    ]);
  });

  it('moves an en-route job back to scheduled when the window changes', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id], {
      status: 'en_route',
      enRouteAt: new Date(),
    });
    const res = await inject(dispatcher, 'POST', `/jobs/${job.id}/schedule`, {
      start: WED_10AM,
      end: WED_12PM,
      technicianIds: [tech.id],
    });
    expect(res.json<ScheduleResultDto>().job).toMatchObject({
      status: 'scheduled',
      enRouteAt: null,
    });
  });

  it('answers 409 on overlap unless forced, and refuses started or closed jobs', async () => {
    await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const job = await seedJob(t.db, customer);
    const body = { start: '2027-01-20T14:00:00.000Z', end: WED_11AM, technicianIds: [tech.id] };
    const blocked = await inject(dispatcher, 'POST', `/jobs/${job.id}/schedule`, body);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().conflicts).toHaveLength(1);
    const [unchanged] = await t.db.select().from(jobs).where(eq(jobs.id, job.id));
    expect(unchanged!.status).toBe('unscheduled');
    expect(
      (await inject(dispatcher, 'POST', `/jobs/${job.id}/schedule`, { ...body, force: true }))
        .statusCode,
    ).toBe(200);

    for (const status of ['in_progress', 'completed', 'canceled'] as const) {
      const closed = await seedScheduledJob(t.db, customer, WED_8AM, [], { status });
      const res = await inject(dispatcher, 'POST', `/jobs/${closed.id}/schedule`, {
        start: WED_10AM,
        end: WED_12PM,
        technicianIds: [],
      });
      expect(res.statusCode).toBe(409);
    }
  });

  it('validates and guards', async () => {
    const job = await seedJob(t.db, customer);
    const bad = await inject(dispatcher, 'POST', `/jobs/${job.id}/schedule`, {
      start: WED_10AM,
      end: WED_8AM,
      technicianIds: [],
    });
    expect(bad.statusCode).toBe(400);
    const tooLong = await inject(dispatcher, 'POST', `/jobs/${job.id}/schedule`, {
      start: WED_8AM,
      end: '2027-01-22T13:00:00.000Z',
      technicianIds: [],
    });
    expect(tooLong.statusCode).toBe(400);
    const body = { start: WED_8AM, end: WED_10AM, technicianIds: [] };
    expect((await inject(tech, 'POST', `/jobs/${job.id}/schedule`, body)).statusCode).toBe(403);
    expect((await inject(null, 'POST', `/jobs/${job.id}/schedule`, body)).statusCode).toBe(401);
    expect(
      (
        await inject(
          dispatcher,
          'POST',
          '/jobs/00000000-0000-4000-8000-000000000000/schedule',
          body,
        )
      ).statusCode,
    ).toBe(404);
  });
});

describe('POST /jobs/:id/cancel', () => {
  it('cancels a scheduled job, audits it and tells the customer', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const res = await inject(dispatcher, 'POST', `/jobs/${job.id}/cancel`, {
      reason: 'Customer fixed it',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<JobDto>()).toMatchObject({
      status: 'canceled',
      cancelReason: 'Customer fixed it',
    });
    expect(notifyMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ key: 'job_canceled' }),
    );
    const [entry] = await t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityId, job.id), eq(auditLog.action, 'job.canceled')));
    expect(entry).toBeDefined();
    expect(
      (await inject(dispatcher, 'POST', `/jobs/${job.id}/cancel`, { reason: 'again' })).statusCode,
    ).toBe(409);
  });

  it('does not message customers about jobs that never had a date, and refuses jobs in progress', async () => {
    const job = await seedJob(t.db, customer);
    expect(
      (await inject(dispatcher, 'POST', `/jobs/${job.id}/cancel`, { reason: 'Duplicate' }))
        .statusCode,
    ).toBe(200);
    expect(notifyMock).not.toHaveBeenCalled();
    const started = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id], {
      status: 'in_progress',
    });
    expect(
      (await inject(dispatcher, 'POST', `/jobs/${started.id}/cancel`, { reason: 'x' })).statusCode,
    ).toBe(409);
  });

  it('validates and guards', async () => {
    const job = await seedJob(t.db, customer);
    expect(
      (await inject(dispatcher, 'POST', `/jobs/${job.id}/cancel`, { reason: '  ' })).statusCode,
    ).toBe(400);
    expect((await inject(tech, 'POST', `/jobs/${job.id}/cancel`, { reason: 'x' })).statusCode).toBe(
      403,
    );
    expect((await inject(null, 'POST', `/jobs/${job.id}/cancel`, { reason: 'x' })).statusCode).toBe(
      401,
    );
  });
});

describe('technicians on a job', () => {
  it('adds (first one leads), changes the lead and removes (next one leads)', async () => {
    const job = await seedJob(t.db, customer);
    const added = await inject(dispatcher, 'POST', `/jobs/${job.id}/assignments`, {
      staffUserId: tech.id,
    });
    expect(added.statusCode).toBe(201);
    expect(added.json<ScheduleResultDto>().job.technicians).toEqual([
      expect.objectContaining({ id: tech.id, isLead: true }),
    ]);
    await inject(dispatcher, 'POST', `/jobs/${job.id}/assignments`, { staffUserId: tech2.id });
    expect(
      (await inject(dispatcher, 'POST', `/jobs/${job.id}/assignments`, { staffUserId: tech2.id }))
        .statusCode,
    ).toBe(409);

    const lead = await inject(dispatcher, 'POST', `/jobs/${job.id}/lead`, {
      staffUserId: tech2.id,
    });
    expect(lead.json<JobDto>().technicians.find((x) => x.isLead)!.id).toBe(tech2.id);

    const removed = await inject(dispatcher, 'DELETE', `/jobs/${job.id}/assignments/${tech2.id}`);
    expect(removed.statusCode).toBe(200);
    expect(removed.json<JobDto>().technicians).toEqual([
      expect.objectContaining({ id: tech.id, isLead: true }),
    ]);
    expect(
      (await inject(dispatcher, 'DELETE', `/jobs/${job.id}/assignments/${tech2.id}`)).statusCode,
    ).toBe(404);
    expect(
      (await inject(dispatcher, 'POST', `/jobs/${job.id}/lead`, { staffUserId: tech2.id }))
        .statusCode,
    ).toBe(404);

    const events = await t.db.select().from(jobEvents).where(eq(jobEvents.jobId, job.id));
    expect(
      events
        .filter((e) => e.type === 'assigned')
        .map((e) => e.note)
        .sort(),
    ).toEqual(['Ana Gómez', 'Carlos Pérez']);
  });

  it('warns about overlaps when adding to a scheduled job', async () => {
    await seedScheduledJob(t.db, customer, WED_8AM, [tech2.id]);
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const blocked = await inject(dispatcher, 'POST', `/jobs/${job.id}/assignments`, {
      staffUserId: tech2.id,
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().conflicts[0].technicianId).toBe(tech2.id);
    const forced = await inject(dispatcher, 'POST', `/jobs/${job.id}/assignments`, {
      staffUserId: tech2.id,
      force: true,
      isLead: true,
    });
    expect(forced.statusCode).toBe(201);
    expect(forced.json<ScheduleResultDto>().job.technicians.find((x) => x.isLead)!.id).toBe(
      tech2.id,
    );
  });

  it('refuses closed jobs and guards the routes', async () => {
    const done = await seedJob(t.db, customer, { status: 'completed' }, [tech.id]);
    expect(
      (await inject(dispatcher, 'POST', `/jobs/${done.id}/assignments`, { staffUserId: tech2.id }))
        .statusCode,
    ).toBe(409);
    expect(
      (await inject(dispatcher, 'DELETE', `/jobs/${done.id}/assignments/${tech.id}`)).statusCode,
    ).toBe(409);
    const job = await seedJob(t.db, customer);
    expect(
      (await inject(dispatcher, 'POST', `/jobs/${job.id}/assignments`, { staffUserId: 'x' }))
        .statusCode,
    ).toBe(400);
    expect(
      (await inject(tech, 'POST', `/jobs/${job.id}/assignments`, { staffUserId: tech.id }))
        .statusCode,
    ).toBe(403);
    expect(
      (await inject(tech, 'DELETE', `/jobs/${job.id}/assignments/${tech.id}`)).statusCode,
    ).toBe(403);
    expect(
      (await inject(tech, 'POST', `/jobs/${job.id}/lead`, { staffUserId: tech.id })).statusCode,
    ).toBe(403);
    expect(
      (await inject(null, 'POST', `/jobs/${job.id}/assignments`, { staffUserId: tech.id }))
        .statusCode,
    ).toBe(401);
    const rows = await t.db.select().from(jobAssignments).where(eq(jobAssignments.jobId, job.id));
    expect(rows).toHaveLength(0);
  });
});

describe('GET /calendar', () => {
  it('returns jobs overlapping the range with technicians, customer and address', async () => {
    const inRange = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const spanning = await seedScheduledJob(
      t.db,
      customer,
      '2027-01-19T04:00:00.000Z',
      [tech2.id],
      {},
      20,
    ); // ends 01-20 00:00Z
    await seedScheduledJob(t.db, customer, '2027-01-25T13:00:00.000Z', [tech.id]);
    await seedScheduledJob(t.db, customer, WED_10AM, [tech.id], { status: 'canceled' });
    await seedJob(t.db, customer); // unscheduled

    const res = await inject(
      dispatcher,
      'GET',
      '/calendar?from=2027-01-19T05:00:00.000Z&to=2027-01-21T05:00:00.000Z',
    );
    expect(res.statusCode).toBe(200);
    const body = res.json<CalendarDto>();
    expect(body.jobs.map((j) => j.id)).toEqual([spanning.id, inRange.id]);
    expect(body.jobs[1]).toMatchObject({
      customer: { displayName: 'María López' },
      property: { line1: expect.any(String) },
      technicians: [expect.objectContaining({ id: tech.id, color: expect.any(String) })],
    });
    expect(body.technicians.map((x) => x.id).sort()).toEqual([tech.id, tech2.id].sort());

    const filtered = (
      await inject(
        dispatcher,
        'GET',
        `/calendar?from=2027-01-19T05:00:00.000Z&to=2027-01-21T05:00:00.000Z&technicianId=${tech.id}`,
      )
    ).json<CalendarDto>();
    expect(filtered.jobs.map((j) => j.id)).toEqual([inRange.id]);
    expect(filtered.technicians.map((x) => x.id)).toEqual([tech.id]);
  });

  it('shows technicians only their own jobs', async () => {
    const mine = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    await seedScheduledJob(t.db, customer, WED_8AM, [tech2.id]);
    const res = await inject(
      tech,
      'GET',
      `/calendar?from=2027-01-20T05:00:00.000Z&to=2027-01-21T05:00:00.000Z&technicianId=${tech2.id}`,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json<CalendarDto>().jobs.map((j) => j.id)).toEqual([mine.id]);
    expect(res.json<CalendarDto>().technicians.map((x) => x.id)).toEqual([tech.id]);
  });

  it('validates the range (at most 31 days) and requires sign-in', async () => {
    expect(
      (
        await inject(
          dispatcher,
          'GET',
          '/calendar?from=2027-01-01T00:00:00Z&to=2027-02-02T00:00:00Z',
        )
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await inject(
          dispatcher,
          'GET',
          '/calendar?from=2027-01-02T00:00:00Z&to=2027-01-01T00:00:00Z',
        )
      ).statusCode,
    ).toBe(400);
    expect((await inject(dispatcher, 'GET', '/calendar')).statusCode).toBe(400);
    expect(
      (
        await inject(
          dispatcher,
          'GET',
          '/calendar?from=2027-01-01T00:00:00Z&to=2027-02-01T00:00:00Z',
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (await inject(null, 'GET', '/calendar?from=2027-01-01T00:00:00Z&to=2027-01-02T00:00:00Z'))
        .statusCode,
    ).toBe(401);
  });
});

describe('GET /jobs/:id/timeline', () => {
  it('lists the events in order with who did them', async () => {
    const created = await inject(dispatcher, 'POST', '/jobs', {
      customerId: customer.id,
      propertyId: customer.propertyId,
      type: 'service_call',
      summary: 'x',
      window: { start: WED_8AM, end: WED_10AM },
      technicianIds: [tech.id],
    });
    const jobId = created.json<ScheduleResultDto>().job.id;
    const res = await inject(tech, 'GET', `/jobs/${jobId}/timeline`);
    expect(res.statusCode).toBe(200);
    const items = res.json<{ items: JobEventDto[] }>().items;
    expect(items.map((e) => e.type)).toEqual(
      expect.arrayContaining(['created', 'scheduled', 'assigned']),
    );
    expect(items[0]).toMatchObject({
      type: 'created',
      staffUserId: dispatcher.id,
      staffName: expect.stringContaining('dispatcher'),
    });
    expect((await inject(tech2, 'GET', `/jobs/${jobId}/timeline`)).statusCode).toBe(404);
    expect((await inject(null, 'GET', `/jobs/${jobId}/timeline`)).statusCode).toBe(401);
  });
});
