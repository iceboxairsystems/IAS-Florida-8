/**
 * Jobs: creation, office edits, scheduling with overlap warnings, technician
 * assignments, the technician workflow (en route -> start -> pause/resume ->
 * complete) and the read models used by the team app (list, calendar, my jobs,
 * job detail, timeline).
 *
 * State machine:
 *   unscheduled -> scheduled            (schedule)
 *   scheduled   -> scheduled            (reschedule; en_route goes back to scheduled when the window moves)
 *   scheduled   -> en_route             (technician taps "on my way"; the customer is told)
 *   scheduled | en_route -> in_progress (start; after-hours computed from the start time)
 *   in_progress -> in_progress          (pause / resume, tracked with pausedAt)
 *   in_progress -> completed            (complete; the invoice is generated in the same transaction)
 *   unscheduled | scheduled | en_route -> canceled
 *   completed and canceled are final.
 *
 * Technicians only see and act on jobs assigned to them: anything else is a 404.
 */
import {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNotNull,
  lt,
  ne,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import {
  BUSY_JOB_STATUSES,
  can,
  formatJobNumber,
  isAfterHours,
  isEmergencyDispatchOpen,
  type BusinessSettings,
  type ConflictCheckQuery,
  type CreateJobInput,
  type JobActionInput,
  type JobStatus,
  type JobSummaryDto,
  type JobType,
  type Language,
  type ListJobsQuery,
  type NotificationKey,
  type Page,
  type PauseJobInput,
  type ScheduleJobInput,
  type ScheduleWarningDto,
  type StaffRole,
  type UpdateJobInput,
} from '@ias/shared';
import type { Database, DbOrTx } from '../../db/client';
import {
  attachments,
  customers,
  equipment,
  estimates,
  findings,
  invoices,
  jobAssignments,
  jobEvents,
  jobs,
  memberships,
  properties,
  serviceRequests,
  staffUsers,
} from '../../db/schema';
import { audit } from '../../lib/audit';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors';
import { getSettings } from '../../lib/settings';
import { createInvoiceForCompletedJob } from '../invoices/service';
import { getPricingMembership, recordMaintenanceVisit } from '../memberships/service';
import { COMPANY } from '../notifications/company';
import { notify } from '../notifications/service';
import { markRequestScheduled } from '../requests/service';
import {
  firstName,
  toJobDetailDto,
  toJobSummaryDto,
  type AddressRow,
  type CustomerBrief,
  type JobEventRow,
  type JobRow,
  type ScheduleConflict,
  type TechnicianRow,
} from './dto';
import { formatVisitTimes, localDayRange, localToday } from './time';

/** The signed-in staff member acting on a job. */
export interface Actor {
  id: string;
  role: StaffRole;
  name: string;
}

/** Owner and dispatcher see every job; technicians only theirs. */
export function isOffice(actor: Pick<Actor, 'role'>): boolean {
  return can(actor.role, 'jobs.read_all');
}

/** Job types whose completion counts as a membership maintenance visit. */
const MAINTENANCE_TYPES: readonly JobType[] = ['maintenance', 'commercial_maintenance'];

const DEFAULT_ESTIMATED_MINUTES = 60;
/** Largest number of rows the calendar returns (31 days of a small team fits easily). */
const CALENDAR_ROW_LIMIT = 2000;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** A booking overlaps other jobs for some technician and `force` wasn't set (409 with the list). */
export class ScheduleConflictError extends AppError {
  constructor(
    readonly conflicts: ScheduleConflict[],
    timeZone: string,
  ) {
    super(
      409,
      'conflict',
      conflicts.length === 1
        ? 'This time overlaps another job for a technician'
        : 'This time overlaps other jobs for the technicians',
      { technicianIds: conflicts.map((c) => describeConflict(c, timeZone)) },
    );
    this.name = 'ScheduleConflictError';
  }
}

function describeConflict(c: ScheduleConflict, timeZone: string): string {
  const { date, window } = formatVisitTimes(c.start, c.end, 'en', timeZone);
  return `${c.technicianName} already has ${formatJobNumber(c.jobNumber)} (${c.summary}) on ${date}, ${window}`;
}

const STATUS_MESSAGES: Record<JobStatus, string> = {
  unscheduled: 'This job is not scheduled yet',
  scheduled: 'This job has not started yet',
  en_route: 'The technician is already on the way',
  in_progress: 'This job is already in progress',
  completed: 'This job is already completed',
  canceled: 'This job was canceled',
};

const statusConflict = (status: JobStatus) => conflict(STATUS_MESSAGES[status]);

/**
 * "On my way" and "Start" are for the day of the visit (business time zone): a
 * mis-tap days early would text the customer and start the clock. A job
 * without a window (unscheduled but assigned) can start any day.
 */
function assertVisitDay(job: Pick<JobRow, 'scheduledStart'>, now: Date, settings: BusinessSettings): void {
  if (!job.scheduledStart) return;
  if (localToday(job.scheduledStart, settings.timezone) !== localToday(now, settings.timezone)) {
    throw conflict('This visit is booked for another day. You can start it on the day of the visit.');
  }
}

// ---------------------------------------------------------------------------
// Cursors (keyset pagination on a bigint sort key + id)
// ---------------------------------------------------------------------------

export function encodeCursor(sortKey: string, id: string): string {
  return Buffer.from(JSON.stringify([sortKey, id])).toString('base64url');
}

export function decodeCursor(cursor: string): { sortKey: string; id: string } {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      Array.isArray(value) &&
      typeof value[0] === 'string' &&
      /^-?\d{1,19}$/.test(value[0]) &&
      typeof value[1] === 'string' &&
      /^[0-9a-f-]{36}$/i.test(value[1])
    ) {
      return { sortKey: value[0], id: value[1] };
    }
  } catch {
    // fall through
  }
  throw badRequest('Invalid page cursor', { cursor: ['Invalid page cursor'] });
}

/** Microseconds since the epoch as bigint: exact keyset key for a timestamptz expression. */
export const epochMicros = (expr: SQL) => sql`(extract(epoch from ${expr}) * 1000000)::bigint`;

// ---------------------------------------------------------------------------
// Loading helpers
// ---------------------------------------------------------------------------

/** Technicians of each job, lead first. */
export async function loadTechnicians(
  db: DbOrTx,
  jobIds: string[],
): Promise<Map<string, TechnicianRow[]>> {
  const map = new Map<string, TechnicianRow[]>();
  if (!jobIds.length) return map;
  const rows = await db
    .select({
      jobId: jobAssignments.jobId,
      staffUserId: jobAssignments.staffUserId,
      isLead: jobAssignments.isLead,
      assignedAt: jobAssignments.assignedAt,
      name: staffUsers.name,
      color: staffUsers.color,
    })
    .from(jobAssignments)
    .innerJoin(staffUsers, eq(staffUsers.id, jobAssignments.staffUserId))
    .where(inArray(jobAssignments.jobId, [...new Set(jobIds)]))
    .orderBy(desc(jobAssignments.isLead), asc(jobAssignments.assignedAt), asc(staffUsers.name));
  for (const row of rows) {
    const list = map.get(row.jobId) ?? [];
    list.push(row);
    map.set(row.jobId, list);
  }
  return map;
}

export async function isAssigned(db: DbOrTx, jobId: string, staffUserId: string): Promise<boolean> {
  const [row] = await db
    .select({ jobId: jobAssignments.jobId })
    .from(jobAssignments)
    .where(and(eq(jobAssignments.jobId, jobId), eq(jobAssignments.staffUserId, staffUserId)))
    .limit(1);
  return Boolean(row);
}

/**
 * Loads a job the actor may see: the office sees all, a technician only jobs
 * assigned to them (404 otherwise). `lock` takes a row lock for state changes.
 */
export async function getJobForActor(
  db: DbOrTx,
  jobId: string,
  actor: Actor,
  options: { lock?: boolean } = {},
): Promise<JobRow> {
  const query = db.select().from(jobs).where(eq(jobs.id, jobId));
  const [job] = options.lock ? await query.for('update') : await query;
  if (!job) throw notFound('Job');
  if (!isOffice(actor) && !(await isAssigned(db, job.id, actor.id))) throw notFound('Job');
  return job;
}

const summaryColumns = {
  job: jobs,
  customer: {
    id: customers.id,
    displayName: customers.displayName,
    type: customers.type,
    phone: customers.phone,
  },
  property: {
    id: properties.id,
    label: properties.label,
    line1: properties.line1,
    line2: properties.line2,
    city: properties.city,
    state: properties.state,
    zip: properties.zip,
  },
};

interface SummaryRow {
  job: JobRow;
  customer: CustomerBrief;
  property: AddressRow;
}

/** Maps joined rows to summaries, loading the technicians in one query. */
export async function toSummaries(db: DbOrTx, rows: SummaryRow[]): Promise<JobSummaryDto[]> {
  const techs = await loadTechnicians(
    db,
    rows.map((r) => r.job.id),
  );
  return rows.map((r) => toJobSummaryDto(r.job, r.customer, r.property, techs.get(r.job.id) ?? []));
}

/** Summaries of the jobs matching `where`, in `orderBy` order. */
export async function querySummaries(
  db: DbOrTx,
  where: SQL | undefined,
  orderBy: SQL[],
  limit?: number,
): Promise<JobSummaryDto[]> {
  const query = db
    .select(summaryColumns)
    .from(jobs)
    .innerJoin(customers, eq(customers.id, jobs.customerId))
    .innerJoin(properties, eq(properties.id, jobs.propertyId))
    .where(where)
    .orderBy(...orderBy);
  const rows = limit ? await query.limit(limit) : await query;
  return toSummaries(db, rows);
}

/** Jobs assigned to a staff member (for use inside `where`). */
export function assignedTo(staffUserId: string): SQL {
  return inArray(
    jobs.id,
    sql`(select ${jobAssignments.jobId} from ${jobAssignments} where ${jobAssignments.staffUserId} = ${staffUserId})`,
  );
}

/** Window overlaps [from, to). */
export function windowOverlaps(from: Date, to: Date): SQL {
  return and(
    isNotNull(jobs.scheduledStart),
    lt(jobs.scheduledStart, to),
    gt(jobs.scheduledEnd, from),
  )!;
}

/** No technician assigned (for use inside `where`). */
export function unassigned(db: DbOrTx): SQL {
  return notExists(
    db
      .select({ one: sql`1` })
      .from(jobAssignments)
      .where(eq(jobAssignments.jobId, jobs.id)),
  );
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

async function assertPropertyOfCustomer(
  db: DbOrTx,
  propertyId: string,
  customerId: string,
): Promise<void> {
  const [property] = await db
    .select({ customerId: properties.customerId, archivedAt: properties.archivedAt })
    .from(properties)
    .where(eq(properties.id, propertyId));
  if (!property || property.customerId !== customerId) {
    throw badRequest('Choose one of this customer’s addresses', {
      propertyId: ['This address does not belong to the customer'],
    });
  }
  if (property.archivedAt) {
    throw badRequest('This address is archived', { propertyId: ['This address is archived'] });
  }
}

async function assertMembershipOfCustomer(
  db: DbOrTx,
  membershipId: string,
  customerId: string,
): Promise<void> {
  const [membership] = await db
    .select({ customerId: memberships.customerId })
    .from(memberships)
    .where(eq(memberships.id, membershipId));
  if (!membership || membership.customerId !== customerId) {
    throw badRequest('Choose one of this customer’s memberships', {
      membershipId: ['This membership does not belong to the customer'],
    });
  }
}

/** Every id must be an active staff member. Returns their names. */
async function activeStaffNames(db: DbOrTx, ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (!ids.length) return names;
  const rows = await db
    .select({ id: staffUsers.id, name: staffUsers.name, active: staffUsers.active })
    .from(staffUsers)
    .where(inArray(staffUsers.id, ids));
  for (const row of rows) if (row.active) names.set(row.id, row.name);
  if (ids.some((id) => !names.has(id))) {
    throw badRequest('Choose active team members', {
      technicianIds: ['One of the technicians is not an active team member'],
    });
  }
  return names;
}

// ---------------------------------------------------------------------------
// Conflicts and warnings
// ---------------------------------------------------------------------------

/**
 * A job keeps its technicians busy from the window start until the later of
 * the window end and start + estimated minutes. Back-to-back windows
 * (8–10, then 10–12) don't overlap.
 */
export function busyUntil(start: Date, end: Date, estimatedMinutes: number): Date {
  return new Date(Math.max(end.getTime(), start.getTime() + estimatedMinutes * 60_000));
}

const busyEndSql = sql`greatest(${jobs.scheduledEnd}, ${jobs.scheduledStart} + ${jobs.estimatedMinutes} * interval '1 minute')`;

/**
 * Serializes bookings per technician until the transaction ends, so two
 * people booking the same technician at the same moment can't both pass the
 * overlap check (each would otherwise miss the other's uncommitted job).
 * Ids are locked in a fixed order, so concurrent bookings can't deadlock.
 */
export async function lockTechnicianSchedules(tx: DbOrTx, technicianIds: string[]): Promise<void> {
  for (const id of [...new Set(technicianIds)].sort()) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`tech_schedule:${id}`}, 0))`);
  }
}

/**
 * Jobs that overlap the window for any of the technicians. Takes the
 * technicians' schedule locks first (see lockTechnicianSchedules): call it
 * inside the transaction that books the window.
 */
export async function findConflicts(
  db: DbOrTx,
  input: {
    start: Date;
    end: Date;
    estimatedMinutes: number;
    technicianIds: string[];
    excludeJobId?: string;
  },
): Promise<ScheduleConflict[]> {
  if (!input.technicianIds.length) return [];
  await lockTechnicianSchedules(db, input.technicianIds);
  const until = busyUntil(input.start, input.end, input.estimatedMinutes);
  return db
    .select({
      technicianId: jobAssignments.staffUserId,
      technicianName: staffUsers.name,
      jobId: jobs.id,
      jobNumber: jobs.number,
      summary: jobs.summary,
      status: jobs.status,
      start: sql<Date>`${jobs.scheduledStart}`.mapWith(jobs.scheduledStart),
      end: sql<Date>`${busyEndSql}`.mapWith(jobs.scheduledEnd),
    })
    .from(jobAssignments)
    .innerJoin(jobs, eq(jobs.id, jobAssignments.jobId))
    .innerJoin(staffUsers, eq(staffUsers.id, jobAssignments.staffUserId))
    .where(
      and(
        inArray(jobAssignments.staffUserId, input.technicianIds),
        inArray(jobs.status, [...BUSY_JOB_STATUSES]),
        input.excludeJobId ? ne(jobs.id, input.excludeJobId) : undefined,
        isNotNull(jobs.scheduledStart),
        isNotNull(jobs.scheduledEnd),
        lt(jobs.scheduledStart, until),
        sql`${busyEndSql} > ${input.start.toISOString()}::timestamptz`,
      ),
    )
    .orderBy(asc(jobs.scheduledStart), asc(staffUsers.name));
}

/** Informational notes about a proposed start time (never block the booking). */
export function scheduleWarnings(
  start: Date,
  emergency: boolean,
  settings: BusinessSettings,
  now: Date = new Date(),
): ScheduleWarningDto[] {
  const warnings: ScheduleWarningDto[] = [];
  if (start.getTime() < now.getTime() - 5 * 60_000) {
    warnings.push({ code: 'in_the_past', message: 'This window starts in the past' });
  }
  if (emergency && !isEmergencyDispatchOpen(start, settings)) {
    warnings.push({
      code: 'outside_emergency_dispatch',
      message: `Emergency dispatch runs from ${settings.emergencyDispatchFrom} to ${settings.emergencyDispatchUntil}`,
    });
  }
  if (isAfterHours(start, settings)) {
    warnings.push({
      code: 'after_hours',
      message: 'This visit is outside regular hours, so the after-hours fee may apply',
    });
  }
  return warnings;
}

/** Overlaps and warnings for a proposed window, without booking anything. */
export async function checkConflicts(
  db: DbOrTx,
  query: ConflictCheckQuery,
): Promise<{ conflicts: ScheduleConflict[]; warnings: ScheduleWarningDto[] }> {
  let estimatedMinutes = query.estimatedMinutes ?? DEFAULT_ESTIMATED_MINUTES;
  let emergency = query.emergency ?? false;
  if (query.jobId) {
    const [job] = await db
      .select({ estimatedMinutes: jobs.estimatedMinutes, emergency: jobs.emergency })
      .from(jobs)
      .where(eq(jobs.id, query.jobId));
    if (!job) throw notFound('Job');
    estimatedMinutes = query.estimatedMinutes ?? job.estimatedMinutes;
    emergency = query.emergency ?? job.emergency;
  }
  const start = new Date(query.start);
  const conflicts = await findConflicts(db, {
    start,
    end: new Date(query.end),
    estimatedMinutes,
    technicianIds: [...new Set(query.technicianIds)],
    ...(query.jobId ? { excludeJobId: query.jobId } : {}),
  });
  return { conflicts, warnings: scheduleWarnings(start, emergency, await getSettings(db)) };
}

// ---------------------------------------------------------------------------
// Customer messages
// ---------------------------------------------------------------------------

/** The closing sentence of the completion message: it only mentions an invoice when one exists. */
const BILLING_NOTES: Record<'invoiced' | 'none', Record<Language, string>> = {
  invoiced: {
    en: `You'll find the details and your invoice in the ${COMPANY.name} app.`,
    es: `Encontrarás los detalles y tu factura en la app de ${COMPANY.name}.`,
  },
  none: {
    en: `There is nothing to pay for this visit. You'll find the details in the ${COMPANY.name} app.`,
    es: `Esta visita no tiene cargo. Encontrarás los detalles en la app de ${COMPANY.name}.`,
  },
};

async function notifyJob(
  db: DbOrTx,
  key: NotificationKey,
  job: JobRow,
  settings: BusinessSettings,
  options: { dedupeKey: string; vars?: Record<string, string | number>; billing?: 'invoiced' | 'none' },
): Promise<void> {
  const [row] = await db
    .select({
      language: customers.language,
      displayName: customers.displayName,
      firstName: customers.firstName,
      line1: properties.line1,
      line2: properties.line2,
      city: properties.city,
    })
    .from(jobs)
    .innerJoin(customers, eq(customers.id, jobs.customerId))
    .innerJoin(properties, eq(properties.id, jobs.propertyId))
    .where(eq(jobs.id, job.id));
  if (!row) return;
  const times = job.scheduledStart
    ? formatVisitTimes(job.scheduledStart, job.scheduledEnd, row.language, settings.timezone)
    : { date: '', time: '', window: '' };
  await notify(db, {
    key,
    customerId: job.customerId,
    vars: {
      customerName: row.firstName ?? row.displayName,
      jobNumber: formatJobNumber(job.number),
      summary: job.summary,
      address: [row.line1, row.line2, row.city].filter(Boolean).join(', '),
      date: times.date,
      time: times.time,
      window: times.window,
      ...(options.billing ? { billingNote: BILLING_NOTES[options.billing][row.language] } : {}),
      ...options.vars,
    },
    dedupeKey: options.dedupeKey,
    related: { type: 'job', id: job.id },
  });
}

/** First name of the technician to mention to the customer: the actor if assigned, else the lead. */
async function technicianFirstName(
  db: DbOrTx,
  jobId: string,
  actor: Actor,
): Promise<string | null> {
  const techs = (await loadTechnicians(db, [jobId])).get(jobId) ?? [];
  const tech = techs.find((t) => t.staffUserId === actor.id) ?? techs[0];
  return tech ? firstName(tech.name) : null;
}

// ---------------------------------------------------------------------------
// Assignments
// ---------------------------------------------------------------------------

async function addEvent(
  db: DbOrTx,
  jobId: string,
  type: JobEventRow['type'],
  actor: Actor | null,
  extra: {
    note?: string | null;
    latitude?: number | undefined;
    longitude?: number | undefined;
    at?: Date;
  } = {},
): Promise<void> {
  await db.insert(jobEvents).values({
    jobId,
    type,
    staffUserId: actor?.id ?? null,
    note: extra.note ?? null,
    latitude: extra.latitude ?? null,
    longitude: extra.longitude ?? null,
    // now() is fixed for the whole transaction; clock_timestamp() keeps events of one action in order.
    at: extra.at ?? sql`clock_timestamp()`,
  });
}

/** Makes `leadId` the only lead of the job. */
async function setLeadRow(db: DbOrTx, jobId: string, leadId: string): Promise<void> {
  await db
    .update(jobAssignments)
    .set({ isLead: sql`${jobAssignments.staffUserId} = ${leadId}` })
    .where(eq(jobAssignments.jobId, jobId));
}

/** Replaces the job's technicians with `ids`, recording assigned/unassigned events. */
async function syncAssignments(
  db: DbOrTx,
  jobId: string,
  ids: string[],
  names: Map<string, string>,
  actor: Actor,
) {
  const current = await db
    .select({
      staffUserId: jobAssignments.staffUserId,
      isLead: jobAssignments.isLead,
      name: staffUsers.name,
    })
    .from(jobAssignments)
    .innerJoin(staffUsers, eq(staffUsers.id, jobAssignments.staffUserId))
    .where(eq(jobAssignments.jobId, jobId));
  const wanted = new Set(ids);
  const removed = current.filter((a) => !wanted.has(a.staffUserId));
  const currentIds = new Set(current.map((a) => a.staffUserId));
  const added = ids.filter((id) => !currentIds.has(id));

  if (removed.length) {
    await db.delete(jobAssignments).where(
      and(
        eq(jobAssignments.jobId, jobId),
        inArray(
          jobAssignments.staffUserId,
          removed.map((r) => r.staffUserId),
        ),
      ),
    );
    for (const r of removed) await addEvent(db, jobId, 'unassigned', actor, { note: r.name });
  }
  if (added.length) {
    await db
      .insert(jobAssignments)
      .values(
        added.map((staffUserId) => ({ jobId, staffUserId, isLead: false, assignedById: actor.id })),
      );
    for (const id of added)
      await addEvent(db, jobId, 'assigned', actor, { note: names.get(id) ?? null });
  }
  const keptLead = current.find((a) => a.isLead && wanted.has(a.staffUserId))?.staffUserId;
  const lead = keptLead ?? ids[0];
  if (lead) await setLeadRow(db, jobId, lead);
}

// ---------------------------------------------------------------------------
// Office: create, edit, schedule, cancel, assign
// ---------------------------------------------------------------------------

export interface JobResult {
  job: JobRow;
  technicians: TechnicianRow[];
}

export interface ScheduleResult extends JobResult {
  conflicts: ScheduleConflict[];
  warnings: ScheduleWarningDto[];
}

async function withTechnicians(db: DbOrTx, job: JobRow): Promise<JobResult> {
  const techs = await loadTechnicians(db, [job.id]);
  return { job, technicians: techs.get(job.id) ?? [] };
}

export async function createJob(
  db: Database,
  actor: Actor,
  input: CreateJobInput,
): Promise<ScheduleResult> {
  return db.transaction(async (tx) => {
    const [customer] = await tx
      .select({ id: customers.id, status: customers.status })
      .from(customers)
      .where(eq(customers.id, input.customerId));
    if (!customer) throw notFound('Customer');
    if (customer.status !== 'active')
      throw conflict('This customer is archived. Restore it before booking a visit');
    await assertPropertyOfCustomer(tx, input.propertyId, customer.id);
    if (input.membershipId) await assertMembershipOfCustomer(tx, input.membershipId, customer.id);

    if (input.serviceRequestId) {
      const [request] = await tx
        .select({ customerId: serviceRequests.customerId, status: serviceRequests.status })
        .from(serviceRequests)
        .where(eq(serviceRequests.id, input.serviceRequestId))
        .for('update');
      if (!request || request.customerId !== customer.id) {
        throw badRequest('This visit request belongs to another customer', {
          serviceRequestId: ['This visit request belongs to another customer'],
        });
      }
      if (request.status !== 'new') throw conflict('This visit request was already handled');
    }

    const technicianIds = input.technicianIds ?? [];
    const names = await activeStaffNames(tx, technicianIds);
    const settings = await getSettings(tx);
    const estimatedMinutes = input.estimatedMinutes ?? DEFAULT_ESTIMATED_MINUTES;
    const emergency = input.emergency ?? input.type === 'emergency';
    const window = input.window
      ? { start: new Date(input.window.start), end: new Date(input.window.end) }
      : null;

    let conflicts: ScheduleConflict[] = [];
    if (window) {
      conflicts = await findConflicts(tx, { ...window, estimatedMinutes, technicianIds });
      if (conflicts.length && !input.force)
        throw new ScheduleConflictError(conflicts, settings.timezone);
    }

    const [job] = await tx
      .insert(jobs)
      .values({
        customerId: customer.id,
        propertyId: input.propertyId,
        serviceRequestId: input.serviceRequestId ?? null,
        membershipId: input.membershipId ?? null,
        type: input.type,
        status: window ? 'scheduled' : 'unscheduled',
        summary: input.summary,
        description: input.description ?? null,
        internalNotes: input.internalNotes ?? null,
        scheduledStart: window?.start ?? null,
        scheduledEnd: window?.end ?? null,
        estimatedMinutes,
        diagnosticVisit:
          input.diagnosticVisit ?? (input.type === 'service_call' || input.type === 'emergency'),
        emergency,
        // The fee follows the visit the customer agreed to (docs/PRECIOS.md §5), not the tap on "Start".
        afterHours: window ? isAfterHours(window.start, settings) : false,
        createdById: actor.id,
      })
      .returning();
    if (!job) throw new Error('Job insert returned nothing');

    await addEvent(tx, job.id, 'created', actor);
    if (window) await addEvent(tx, job.id, 'scheduled', actor);
    await syncAssignments(tx, job.id, technicianIds, names, actor);
    if (input.serviceRequestId)
      await markRequestScheduled(tx, input.serviceRequestId, job.id, actor.id);
    if (window)
      await notifyJob(tx, 'job_scheduled', job, settings, { dedupeKey: `job_scheduled:${job.id}` });

    return {
      ...(await withTechnicians(tx, job)),
      conflicts,
      warnings: window ? scheduleWarnings(window.start, emergency, settings) : [],
    };
  });
}

export async function updateJob(
  db: Database,
  request: FastifyRequest,
  actor: Actor,
  jobId: string,
  input: UpdateJobInput,
): Promise<JobResult> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor, { lock: true });
    const closed = job.status === 'completed' || job.status === 'canceled';
    const onlyNotes = Object.entries(input).every(
      ([key, value]) => value === undefined || key === 'internalNotes',
    );
    if (closed && !onlyNotes)
      throw conflict('This job is closed. Only internal notes can be changed');
    if (input.propertyId !== undefined && input.propertyId !== job.propertyId) {
      if (job.status !== 'unscheduled' && job.status !== 'scheduled') {
        throw conflict('The address can only be changed before the technician is on the way');
      }
      await assertPropertyOfCustomer(tx, input.propertyId, job.customerId);
    }
    if (input.membershipId)
      await assertMembershipOfCustomer(tx, input.membershipId, job.customerId);

    const changes: Partial<typeof jobs.$inferInsert> = {};
    if (input.type !== undefined) changes.type = input.type;
    if (input.summary !== undefined) changes.summary = input.summary;
    if (input.description !== undefined) changes.description = input.description;
    if (input.internalNotes !== undefined) changes.internalNotes = input.internalNotes;
    if (input.emergency !== undefined) changes.emergency = input.emergency;
    if (input.diagnosticVisit !== undefined) changes.diagnosticVisit = input.diagnosticVisit;
    if (input.estimatedMinutes !== undefined) changes.estimatedMinutes = input.estimatedMinutes;
    if (input.propertyId !== undefined) changes.propertyId = input.propertyId;
    if (input.membershipId !== undefined) changes.membershipId = input.membershipId;
    if (input.afterHours !== undefined) {
      changes.afterHours = input.afterHours;
      changes.afterHoursOverridden = true;
    }

    const [updated] = await tx.update(jobs).set(changes).where(eq(jobs.id, job.id)).returning();
    if (!updated) throw notFound('Job');

    if (input.afterHours !== undefined && input.afterHours !== job.afterHours) {
      await audit(tx, request, {
        action: 'job.after_hours_overridden',
        entityType: 'job',
        entityId: job.id,
        metadata: { from: job.afterHours, to: input.afterHours },
      });
    }
    const pricingChanges = (['type', 'emergency', 'diagnosticVisit'] as const).filter(
      (key) => input[key] !== undefined && input[key] !== job[key],
    );
    if (pricingChanges.length) {
      await audit(tx, request, {
        action: 'job.pricing_flags_changed',
        entityType: 'job',
        entityId: job.id,
        metadata: Object.fromEntries(
          pricingChanges.map((key) => [key, { from: job[key], to: input[key] }]),
        ),
      });
    }
    return withTechnicians(tx, updated);
  });
}

export async function scheduleJob(
  db: Database,
  actor: Actor,
  jobId: string,
  input: ScheduleJobInput,
): Promise<ScheduleResult> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor, { lock: true });
    if (job.status !== 'unscheduled' && job.status !== 'scheduled' && job.status !== 'en_route') {
      throw statusConflict(job.status);
    }
    const names = await activeStaffNames(tx, input.technicianIds);
    const settings = await getSettings(tx);
    const start = new Date(input.start);
    const end = new Date(input.end);

    const conflicts = await findConflicts(tx, {
      start,
      end,
      estimatedMinutes: job.estimatedMinutes,
      technicianIds: input.technicianIds,
      excludeJobId: job.id,
    });
    if (conflicts.length && !input.force)
      throw new ScheduleConflictError(conflicts, settings.timezone);

    const firstBooking = !job.scheduledStart || job.status === 'unscheduled';
    const windowChanged =
      firstBooking ||
      job.scheduledStart?.getTime() !== start.getTime() ||
      job.scheduledEnd?.getTime() !== end.getTime();
    const stayEnRoute = job.status === 'en_route' && !windowChanged;

    const [updated] = await tx
      .update(jobs)
      .set({
        scheduledStart: start,
        scheduledEnd: end,
        status: stayEnRoute ? 'en_route' : 'scheduled',
        enRouteAt: stayEnRoute ? job.enRouteAt : null,
        ...(job.afterHoursOverridden ? {} : { afterHours: isAfterHours(start, settings) }),
      })
      .where(eq(jobs.id, job.id))
      .returning();
    if (!updated) throw notFound('Job');

    await syncAssignments(tx, job.id, input.technicianIds, names, actor);
    if (firstBooking) {
      await addEvent(tx, job.id, 'scheduled', actor);
      await notifyJob(tx, 'job_scheduled', updated, settings, {
        dedupeKey: `job_scheduled:${job.id}`,
      });
    } else if (windowChanged) {
      await addEvent(tx, job.id, 'rescheduled', actor);
      await notifyJob(tx, 'job_rescheduled', updated, settings, {
        dedupeKey: `job_rescheduled:${job.id}:${start.getTime()}:${end.getTime()}`,
      });
    }

    return {
      ...(await withTechnicians(tx, updated)),
      conflicts,
      warnings: windowChanged ? scheduleWarnings(start, updated.emergency, settings) : [],
    };
  });
}

export async function cancelJob(
  db: Database,
  request: FastifyRequest,
  actor: Actor,
  jobId: string,
  reason: string,
): Promise<JobResult> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor, { lock: true });
    if (job.status === 'in_progress')
      throw conflict('This job is in progress. Complete it instead of canceling');
    if (job.status === 'completed' || job.status === 'canceled') throw statusConflict(job.status);
    const now = new Date();
    const [updated] = await tx
      .update(jobs)
      .set({ status: 'canceled', canceledAt: now, cancelReason: reason, pausedAt: null })
      .where(eq(jobs.id, job.id))
      .returning();
    if (!updated) throw notFound('Job');
    await addEvent(tx, job.id, 'canceled', actor, { note: reason, at: now });
    await audit(tx, request, {
      action: 'job.canceled',
      entityType: 'job',
      entityId: job.id,
      metadata: { previousStatus: job.status },
    });
    // The customer was told about a date only once the job was scheduled.
    if (job.status === 'scheduled' || job.status === 'en_route') {
      const settings = await getSettings(tx);
      await notifyJob(tx, 'job_canceled', updated, settings, {
        dedupeKey: `job_canceled:${job.id}`,
      });
    }
    return withTechnicians(tx, updated);
  });
}

/**
 * Reopens a canceled job: back to scheduled when its window is still ahead,
 * otherwise unscheduled (the window is cleared so the office books a new one).
 * The number, history, technicians and request link are kept (a `reopened`
 * timeline event records the old cancel reason). Refused while a non-void
 * invoice exists for the job.
 */
export async function reopenJob(
  db: Database,
  request: FastifyRequest,
  actor: Actor,
  jobId: string,
  now: Date = new Date(),
): Promise<JobResult> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor, { lock: true });
    if (job.status !== 'canceled') throw conflict('Only a canceled job can be reopened');
    const [billed] = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.jobId, job.id), ne(invoices.status, 'void')))
      .limit(1);
    if (billed) throw conflict('This job already has an invoice. Void the invoice before reopening the job.');
    const windowAhead = Boolean(job.scheduledEnd && job.scheduledEnd.getTime() > now.getTime());
    const status: JobStatus = windowAhead ? 'scheduled' : 'unscheduled';
    const [updated] = await tx
      .update(jobs)
      .set({
        status,
        canceledAt: null,
        cancelReason: null,
        enRouteAt: null,
        ...(windowAhead ? {} : { scheduledStart: null, scheduledEnd: null }),
      })
      .where(eq(jobs.id, job.id))
      .returning();
    if (!updated) throw notFound('Job');
    await addEvent(tx, job.id, 'reopened', actor, {
      note: job.cancelReason ? `Had been canceled: ${job.cancelReason}` : null,
      at: now,
    });
    await audit(tx, request, {
      action: 'job.reopened',
      entityType: 'job',
      entityId: job.id,
      metadata: {
        status,
        windowKept: windowAhead,
        previousCancelReason: job.cancelReason,
        previousWindow: job.scheduledStart ? { start: job.scheduledStart, end: job.scheduledEnd } : null,
      },
    });
    if (windowAhead) {
      // The customer was told the visit was canceled: tell them it is back on.
      const settings = await getSettings(tx);
      await notifyJob(tx, 'job_scheduled', updated, settings, {
        dedupeKey: `job_scheduled:${job.id}:reopened:${now.getTime()}`,
      });
    }
    return withTechnicians(tx, updated);
  });
}

function assertAssignable(job: JobRow): void {
  if (job.status === 'completed' || job.status === 'canceled') {
    throw conflict('Technicians can’t be changed on a closed job');
  }
}

export async function addTechnician(
  db: Database,
  actor: Actor,
  jobId: string,
  input: { staffUserId: string; isLead?: boolean | undefined; force?: boolean | undefined },
): Promise<ScheduleResult> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor, { lock: true });
    assertAssignable(job);
    const names = await activeStaffNames(tx, [input.staffUserId]);
    if (await isAssigned(tx, job.id, input.staffUserId))
      throw conflict('This technician is already on the job');
    const settings = await getSettings(tx);

    let conflicts: ScheduleConflict[] = [];
    if (job.scheduledStart && job.scheduledEnd) {
      conflicts = await findConflicts(tx, {
        start: job.scheduledStart,
        end: job.scheduledEnd,
        estimatedMinutes: job.estimatedMinutes,
        technicianIds: [input.staffUserId],
        excludeJobId: job.id,
      });
      if (conflicts.length && !input.force)
        throw new ScheduleConflictError(conflicts, settings.timezone);
    }

    const [{ count } = { count: 0 }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(jobAssignments)
      .where(eq(jobAssignments.jobId, job.id));
    await tx
      .insert(jobAssignments)
      .values({ jobId: job.id, staffUserId: input.staffUserId, assignedById: actor.id });
    if (input.isLead || count === 0) await setLeadRow(tx, job.id, input.staffUserId);
    await addEvent(tx, job.id, 'assigned', actor, { note: names.get(input.staffUserId) ?? null });
    return { ...(await withTechnicians(tx, job)), conflicts, warnings: [] };
  });
}

export async function removeTechnician(
  db: Database,
  actor: Actor,
  jobId: string,
  staffUserId: string,
): Promise<JobResult> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor, { lock: true });
    assertAssignable(job);
    const [removed] = await tx
      .delete(jobAssignments)
      .where(and(eq(jobAssignments.jobId, job.id), eq(jobAssignments.staffUserId, staffUserId)))
      .returning();
    if (!removed) throw notFound('Assignment');
    if (removed.isLead) {
      const [next] = await tx
        .select({ staffUserId: jobAssignments.staffUserId })
        .from(jobAssignments)
        .where(eq(jobAssignments.jobId, job.id))
        .orderBy(asc(jobAssignments.assignedAt))
        .limit(1);
      if (next) await setLeadRow(tx, job.id, next.staffUserId);
    }
    const [staff] = await tx
      .select({ name: staffUsers.name })
      .from(staffUsers)
      .where(eq(staffUsers.id, staffUserId));
    await addEvent(tx, job.id, 'unassigned', actor, { note: staff?.name ?? null });
    return withTechnicians(tx, job);
  });
}

export async function setLead(
  db: Database,
  actor: Actor,
  jobId: string,
  staffUserId: string,
): Promise<JobResult> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor, { lock: true });
    assertAssignable(job);
    if (!(await isAssigned(tx, job.id, staffUserId))) throw notFound('Assignment');
    await setLeadRow(tx, job.id, staffUserId);
    return withTechnicians(tx, job);
  });
}

// ---------------------------------------------------------------------------
// Technician workflow
// ---------------------------------------------------------------------------

export async function markEnRoute(
  db: Database,
  actor: Actor,
  jobId: string,
  input: JobActionInput,
): Promise<JobResult> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor, { lock: true });
    if (job.status !== 'scheduled' && job.status !== 'unscheduled') throw statusConflict(job.status);
    const techName = await technicianFirstName(tx, job.id, actor);
    if (!techName) throw conflict('Assign a technician before marking the job on the way');
    const now = new Date();
    const settings = await getSettings(tx);
    assertVisitDay(job, now, settings);
    const [updated] = await tx
      .update(jobs)
      .set({ status: 'en_route', enRouteAt: now })
      .where(eq(jobs.id, job.id))
      .returning();
    if (!updated) throw notFound('Job');
    await addEvent(tx, job.id, 'en_route', actor, { ...input, at: now });
    await notifyJob(tx, 'tech_en_route', updated, settings, {
      dedupeKey: `tech_en_route:${job.id}:${now.getTime()}`,
      vars: { technicianName: techName },
    });
    return withTechnicians(tx, updated);
  });
}

export async function startJob(
  db: Database,
  actor: Actor,
  jobId: string,
  input: JobActionInput,
  now: Date = new Date(),
): Promise<JobResult> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor, { lock: true });
    if (job.status !== 'scheduled' && job.status !== 'en_route' && job.status !== 'unscheduled')
      throw statusConflict(job.status);
    const settings = await getSettings(tx);
    assertVisitDay(job, now, settings);
    if (job.status === 'unscheduled' && !(await technicianFirstName(tx, job.id, actor)))
      throw conflict('Assign a technician before starting the job');
    // The office's override wins; otherwise the booked window decides (an unscheduled job: the moment it starts).
    const afterHours = job.afterHoursOverridden
      ? job.afterHours
      : isAfterHours(job.scheduledStart ?? now, settings);
    const [updated] = await tx
      .update(jobs)
      .set({ status: 'in_progress', startedAt: now, afterHours, pausedAt: null })
      .where(eq(jobs.id, job.id))
      .returning();
    if (!updated) throw notFound('Job');
    await addEvent(tx, job.id, 'started', actor, { ...input, at: now });
    return withTechnicians(tx, updated);
  });
}

export async function pauseJob(
  db: Database,
  actor: Actor,
  jobId: string,
  input: PauseJobInput,
): Promise<JobResult> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor, { lock: true });
    if (job.status !== 'in_progress') {
      throw job.status === 'scheduled' || job.status === 'en_route'
        ? conflict('Start the job before pausing it')
        : statusConflict(job.status);
    }
    if (job.pausedAt) throw conflict('This job is already paused');
    const now = new Date();
    const [updated] = await tx
      .update(jobs)
      .set({ pausedAt: now })
      .where(eq(jobs.id, job.id))
      .returning();
    if (!updated) throw notFound('Job');
    await addEvent(tx, job.id, 'paused', actor, {
      note: input.reason ?? null,
      latitude: input.latitude,
      longitude: input.longitude,
      at: now,
    });
    return withTechnicians(tx, updated);
  });
}

export async function resumeJob(
  db: Database,
  actor: Actor,
  jobId: string,
  input: JobActionInput,
): Promise<JobResult> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor, { lock: true });
    if (job.status !== 'in_progress') throw statusConflict(job.status);
    if (!job.pausedAt) throw conflict('This job is not paused');
    const [updated] = await tx
      .update(jobs)
      .set({ pausedAt: null })
      .where(eq(jobs.id, job.id))
      .returning();
    if (!updated) throw notFound('Job');
    await addEvent(tx, job.id, 'resumed', actor, input);
    return withTechnicians(tx, updated);
  });
}

export interface CompleteResult extends JobResult {
  invoiceId: string | null;
}

/**
 * Completes the job in one transaction: status, timeline event, the automatic
 * invoice (diagnostic, after-hours and member pricing are applied by the
 * invoices module), the membership maintenance visit and the customer message.
 */
export async function completeJob(
  db: Database,
  actor: Actor,
  jobId: string,
  input: { workSummary: string; latitude?: number | undefined; longitude?: number | undefined },
): Promise<CompleteResult> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor, { lock: true });
    if (job.status !== 'in_progress') {
      if (job.status === 'scheduled' || job.status === 'en_route')
        throw conflict('Start the job before completing it');
      throw statusConflict(job.status);
    }
    const now = new Date();
    const [updated] = await tx
      .update(jobs)
      .set({
        status: 'completed',
        completedAt: now,
        workSummary: input.workSummary,
        pausedAt: null,
      })
      .where(eq(jobs.id, job.id))
      .returning();
    if (!updated) throw notFound('Job');
    await addEvent(tx, job.id, 'completed', actor, {
      latitude: input.latitude,
      longitude: input.longitude,
      at: now,
    });

    const invoice = await createInvoiceForCompletedJob(tx, job.id, actor.id);
    if (job.membershipId && MAINTENANCE_TYPES.includes(job.type)) {
      await recordMaintenanceVisit(tx, job.membershipId, job.id);
    }
    const settings = await getSettings(tx);
    const techName = await technicianFirstName(tx, job.id, actor);
    await notifyJob(tx, 'job_completed', updated, settings, {
      dedupeKey: `job_completed:${job.id}`,
      vars: { technicianName: techName ?? '', workSummary: input.workSummary },
      // Never send the customer looking for an invoice that does not exist (member visits, no-charge work).
      billing: invoice ? 'invoiced' : 'none',
    });
    return { ...(await withTechnicians(tx, updated)), invoiceId: invoice?.invoiceId ?? null };
  });
}

// ---------------------------------------------------------------------------
// Read models
// ---------------------------------------------------------------------------

export async function listJobs(db: DbOrTx, query: ListJobsQuery): Promise<Page<JobSummaryDto>> {
  const sortKey = epochMicros(sql`coalesce(${jobs.scheduledStart}, ${jobs.createdAt})`);
  const conditions: (SQL | undefined)[] = [];
  if (query.status?.length) conditions.push(inArray(jobs.status, query.status));
  if (query.from) conditions.push(gt(jobs.scheduledEnd, new Date(query.from)));
  if (query.to) conditions.push(lt(jobs.scheduledStart, new Date(query.to)));
  if (query.technicianId) conditions.push(assignedTo(query.technicianId));
  if (query.customerId) conditions.push(eq(jobs.customerId, query.customerId));
  if (query.q) {
    const number = /^(?:j-?)?(\d{1,9})$/i.exec(query.q);
    if (number) conditions.push(eq(jobs.number, Number(number[1])));
    else {
      const pattern = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conditions.push(or(ilike(jobs.summary, pattern), ilike(customers.displayName, pattern)));
    }
  }
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${sortKey}, ${jobs.id}) < (${cursor.sortKey}::bigint, ${cursor.id}::uuid)`,
    );
  }

  const rows = await db
    .select({ ...summaryColumns, sortKey: sql<string>`${sortKey}::text` })
    .from(jobs)
    .innerJoin(customers, eq(customers.id, jobs.customerId))
    .innerJoin(properties, eq(properties.id, jobs.propertyId))
    .where(and(...conditions))
    .orderBy(desc(sortKey), desc(jobs.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  return {
    items: await toSummaries(db, page),
    nextCursor: rows.length > query.limit && last ? encodeCursor(last.sortKey, last.job.id) : null,
  };
}

export async function getCalendar(
  db: DbOrTx,
  actor: Actor,
  query: { from: string; to: string; technicianId?: string | undefined },
): Promise<{ jobs: JobSummaryDto[]; technicians: { id: string; name: string; color: string }[] }> {
  const from = new Date(query.from);
  const to = new Date(query.to);
  // Technicians only ever see their own schedule.
  const technicianId = isOffice(actor) ? query.technicianId : actor.id;
  const list = await querySummaries(
    db,
    and(
      windowOverlaps(from, to),
      ne(jobs.status, 'canceled'),
      technicianId ? assignedTo(technicianId) : undefined,
    ),
    [asc(jobs.scheduledStart), asc(jobs.number)],
    CALENDAR_ROW_LIMIT,
  );

  let technicians: { id: string; name: string; color: string }[];
  if (!isOffice(actor)) {
    const [me] = await db
      .select({ id: staffUsers.id, name: staffUsers.name, color: staffUsers.color })
      .from(staffUsers)
      .where(eq(staffUsers.id, actor.id));
    technicians = me ? [me] : [];
  } else {
    const assignedIds = [...new Set(list.flatMap((j) => j.technicians.map((t) => t.id)))];
    technicians = await db
      .select({ id: staffUsers.id, name: staffUsers.name, color: staffUsers.color })
      .from(staffUsers)
      .where(
        or(
          and(eq(staffUsers.role, 'technician'), eq(staffUsers.active, true)),
          assignedIds.length ? inArray(staffUsers.id, assignedIds) : undefined,
        ),
      )
      .orderBy(asc(staffUsers.name));
    if (technicianId) technicians = technicians.filter((t) => t.id === technicianId);
  }
  return { jobs: list, technicians };
}

/** A staff member's jobs on a local day, in window order. Canceled ones stay listed so the person sees the trace. */
export async function getMyJobs(
  db: DbOrTx,
  actor: Actor,
  date: string | undefined,
  now: Date = new Date(),
): Promise<{ date: string; jobs: JobSummaryDto[] }> {
  const settings = await getSettings(db);
  const day = date ?? localToday(now, settings.timezone);
  const range = localDayRange(day, settings.timezone);
  const list = await querySummaries(
    db,
    and(assignedTo(actor.id), windowOverlaps(range.start, range.end)),
    [asc(jobs.scheduledStart), asc(jobs.number)],
  );
  return { date: day, jobs: list };
}

export async function getJobDetail(db: Database, actor: Actor, jobId: string) {
  const job = await getJobForActor(db, jobId, actor);
  const [
    techs,
    [customer],
    [property],
    equipmentRows,
    membership,
    estimateRows,
    findingRows,
    photoRows,
  ] = await Promise.all([
    loadTechnicians(db, [job.id]),
    db.select().from(customers).where(eq(customers.id, job.customerId)),
    db.select().from(properties).where(eq(properties.id, job.propertyId)),
    db
      .select()
      .from(equipment)
      .where(eq(equipment.propertyId, job.propertyId))
      .orderBy(asc(equipment.status), asc(equipment.createdAt)),
    getPricingMembership(db, job.customerId, new Date()),
    db
      .select({
        id: estimates.id,
        number: estimates.number,
        title: estimates.title,
        status: estimates.status,
        sentAt: estimates.sentAt,
        signedAt: estimates.signedAt,
        createdAt: estimates.createdAt,
      })
      .from(estimates)
      .where(eq(estimates.jobId, job.id))
      // Open estimates first (the technician acts on them); declined, expired and void stay visible with their status.
      .orderBy(
        sql`case when ${estimates.status} in ('draft', 'sent', 'viewed', 'approved') then 0 else 1 end`,
        asc(estimates.createdAt),
      ),
    db.select().from(findings).where(eq(findings.jobId, job.id)).orderBy(asc(findings.createdAt)),
    db
      .select()
      .from(attachments)
      .where(and(eq(attachments.jobId, job.id), inArray(attachments.ownerType, ['job', 'finding'])))
      .orderBy(asc(attachments.createdAt)),
  ]);
  if (!customer || !property) throw notFound('Job');
  return toJobDetailDto({
    job,
    technicians: techs.get(job.id) ?? [],
    customer,
    property,
    equipment: equipmentRows,
    membership,
    estimates: estimateRows,
    findings: findingRows,
    photos: photoRows,
  });
}

export async function getTimeline(db: DbOrTx, actor: Actor, jobId: string) {
  const job = await getJobForActor(db, jobId, actor);
  return db
    .select({ event: jobEvents, staffName: staffUsers.name })
    .from(jobEvents)
    .leftJoin(staffUsers, eq(staffUsers.id, jobEvents.staffUserId))
    .where(eq(jobEvents.jobId, job.id))
    .orderBy(asc(jobEvents.at), asc(jobEvents.id));
}
