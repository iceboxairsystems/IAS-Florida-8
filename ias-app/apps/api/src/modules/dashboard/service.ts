/**
 * Home screen of the team app.
 * - Office (owner, dispatcher): today's jobs by status, jobs that need a date
 *   or a technician, new visit requests, sign-ups to approve, estimates
 *   waiting for the customer, unpaid invoices; the owner also sees money
 *   collected today and this month.
 * - Technician: their jobs today and the next one to go to.
 * "Today" is the business's local day (settings.timezone, America/New_York).
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { can, type JobSummaryDto } from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import {
  customers,
  estimates,
  invoices,
  jobs,
  payments,
  portalUsers,
  serviceRequests,
} from '../../db/schema';
import { getSettings } from '../../lib/settings';
import {
  assignedTo,
  getMyJobs,
  isOffice,
  querySummaries,
  unassigned,
  windowOverlaps,
  type Actor,
} from '../jobs/service';
import { localDayRange, localMonthRange, localToday } from '../jobs/time';

const LIST_LIMIT = 10;
const LATEST_LIMIT = 5;

export interface OfficeDashboardData {
  date: string;
  timezone: string;
  todayJobs: JobSummaryDto[];
  unscheduled: { count: number; jobs: JobSummaryDto[] };
  unassigned: { count: number; jobs: JobSummaryDto[] };
  serviceRequests: {
    newCount: number;
    latest: {
      id: string;
      customerId: string;
      customerName: string;
      kind: string;
      description: string;
      createdAt: Date;
    }[];
  };
  pendingRegistrations: { count: number; latest: { id: string; name: string; createdAt: Date }[] };
  estimatesAwaitingCustomer: {
    count: number;
    latest: {
      id: string;
      number: number;
      title: string;
      status: string;
      customerId: string;
      customerName: string;
      sentAt: Date | null;
    }[];
  };
  unpaidInvoices: { count: number; balanceCents: number };
  payments: { collectedTodayCents: number; collectedThisMonthCents: number } | null;
}

export interface TechnicianDashboardData {
  date: string;
  timezone: string;
  todayJobs: JobSummaryDto[];
  nextJob: JobSummaryDto | null;
}

const count = sql<number>`count(*)::int`;

async function officeDashboard(db: DbOrTx, actor: Actor, now: Date): Promise<OfficeDashboardData> {
  const settings = await getSettings(db);
  const tz = settings.timezone;
  const date = localToday(now, tz);
  const today = localDayRange(date, tz);
  const month = localMonthRange(date, tz);

  const unassignedWhere = and(
    inArray(jobs.status, ['scheduled', 'en_route', 'in_progress']),
    unassigned(db),
  );

  const [
    todayJobs,
    [unscheduledCount],
    unscheduledJobs,
    [unassignedCount],
    unassignedJobs,
    [requestCount],
    latestRequests,
    [registrationCount],
    latestRegistrations,
    [estimateCount],
    latestEstimates,
    [invoiceTotals],
  ] = await Promise.all([
    querySummaries(db, windowOverlaps(today.start, today.end), [
      asc(jobs.scheduledStart),
      asc(jobs.number),
    ]),
    db.select({ count }).from(jobs).where(eq(jobs.status, 'unscheduled')),
    querySummaries(db, eq(jobs.status, 'unscheduled'), [asc(jobs.createdAt)], LIST_LIMIT),
    db.select({ count }).from(jobs).where(unassignedWhere),
    querySummaries(db, unassignedWhere, [asc(jobs.scheduledStart), asc(jobs.number)], LIST_LIMIT),
    db.select({ count }).from(serviceRequests).where(eq(serviceRequests.status, 'new')),
    db
      .select({
        id: serviceRequests.id,
        customerId: serviceRequests.customerId,
        customerName: customers.displayName,
        kind: serviceRequests.kind,
        description: serviceRequests.description,
        createdAt: serviceRequests.createdAt,
      })
      .from(serviceRequests)
      .innerJoin(customers, eq(customers.id, serviceRequests.customerId))
      .where(eq(serviceRequests.status, 'new'))
      .orderBy(desc(serviceRequests.createdAt))
      .limit(LATEST_LIMIT),
    db
      .select({ count })
      .from(portalUsers)
      .where(and(eq(portalUsers.status, 'pending'), isNull(portalUsers.deletedAt))),
    db
      .select({ id: portalUsers.id, name: portalUsers.name, createdAt: portalUsers.createdAt })
      .from(portalUsers)
      .where(and(eq(portalUsers.status, 'pending'), isNull(portalUsers.deletedAt)))
      .orderBy(desc(portalUsers.createdAt))
      .limit(LATEST_LIMIT),
    db
      .select({ count })
      .from(estimates)
      .where(inArray(estimates.status, ['sent', 'viewed'])),
    db
      .select({
        id: estimates.id,
        number: estimates.number,
        title: estimates.title,
        status: estimates.status,
        customerId: estimates.customerId,
        customerName: customers.displayName,
        sentAt: estimates.sentAt,
      })
      .from(estimates)
      .innerJoin(customers, eq(customers.id, estimates.customerId))
      .where(inArray(estimates.status, ['sent', 'viewed']))
      .orderBy(sql`${estimates.sentAt} desc nulls last`, desc(estimates.createdAt))
      .limit(LATEST_LIMIT),
    db
      .select({
        count,
        balanceCents: sql<number>`coalesce(sum(${invoices.totalCents} - ${invoices.amountPaidCents}), 0)::int`,
      })
      .from(invoices)
      .where(inArray(invoices.status, ['open', 'partially_paid'])),
  ]);

  let money: OfficeDashboardData['payments'] = null;
  if (can(actor.role, 'reports.view')) {
    const receivedAt = sql`coalesce(${payments.receivedAt}, ${payments.createdAt})`;
    const collected = (from: Date, to: Date) =>
      db
        .select({
          cents: sql<number>`coalesce(sum(${payments.amountCents} - ${payments.refundedCents}), 0)::int`,
        })
        .from(payments)
        .where(
          and(
            inArray(payments.status, ['succeeded', 'refunded']),
            gte(receivedAt, from.toISOString()),
            lt(receivedAt, to.toISOString()),
          ),
        );
    const [[todayRow], [monthRow]] = await Promise.all([
      collected(today.start, today.end),
      collected(month.start, month.end),
    ]);
    money = {
      collectedTodayCents: todayRow?.cents ?? 0,
      collectedThisMonthCents: monthRow?.cents ?? 0,
    };
  }

  return {
    date,
    timezone: tz,
    todayJobs,
    unscheduled: { count: unscheduledCount?.count ?? 0, jobs: unscheduledJobs },
    unassigned: { count: unassignedCount?.count ?? 0, jobs: unassignedJobs },
    serviceRequests: { newCount: requestCount?.count ?? 0, latest: latestRequests },
    pendingRegistrations: { count: registrationCount?.count ?? 0, latest: latestRegistrations },
    estimatesAwaitingCustomer: { count: estimateCount?.count ?? 0, latest: latestEstimates },
    unpaidInvoices: {
      count: invoiceTotals?.count ?? 0,
      balanceCents: invoiceTotals?.balanceCents ?? 0,
    },
    payments: money,
  };
}

async function technicianDashboard(
  db: DbOrTx,
  actor: Actor,
  now: Date,
): Promise<TechnicianDashboardData> {
  const settings = await getSettings(db);
  const tz = settings.timezone;
  const date = localToday(now, tz);
  const today = localDayRange(date, tz);
  const mine = await getMyJobs(db, actor, date, now);

  // The job under way comes first; otherwise the earliest scheduled job from today on.
  const [active] = await querySummaries(
    db,
    and(assignedTo(actor.id), inArray(jobs.status, ['in_progress', 'en_route'])),
    [sql`case when ${jobs.status} = 'in_progress' then 0 else 1 end`, asc(jobs.scheduledStart)],
    1,
  );
  const [upcoming] = active
    ? [active]
    : await querySummaries(
        db,
        and(
          assignedTo(actor.id),
          eq(jobs.status, 'scheduled'),
          gte(jobs.scheduledStart, today.start),
        ),
        [asc(jobs.scheduledStart), asc(jobs.number)],
        1,
      );
  return { date, timezone: tz, todayJobs: mine.jobs, nextJob: upcoming ?? null };
}

export async function getDashboard(
  db: DbOrTx,
  actor: Actor,
  now: Date = new Date(),
): Promise<
  | { kind: 'office'; data: OfficeDashboardData }
  | { kind: 'technician'; data: TechnicianDashboardData }
> {
  if (isOffice(actor) && can(actor.role, 'dashboard.office')) {
    return { kind: 'office', data: await officeDashboard(db, actor, now) };
  }
  return { kind: 'technician', data: await technicianDashboard(db, actor, now) };
}
