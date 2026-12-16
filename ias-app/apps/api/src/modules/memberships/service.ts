/**
 * Memberships. Owner: payments agent.
 * Cross-module contract (keep these signatures): getPricingMembership,
 * recordMaintenanceVisit, generateMaintenanceReminders.
 *
 * Benefits rule (Terms §6): benefits apply while the membership is active.
 * After a failed payment the membership is `past_due`, but benefits keep
 * applying for `membershipGraceDays` (2) days; after that they pause until
 * the account is paid. A membership starts with its first paid charge.
 */
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  BILLING_CLIENT_PATHS,
  type MaintenanceDueDto,
  type MembershipListQuery,
  type MembershipStatus,
  type Page,
  type PricingMembership,
  type TeamMembershipDto,
} from '@ias/shared';
import type { Database, DbOrTx } from '../../db/client';
import {
  customers,
  jobs,
  memberships,
  membershipVisits,
  properties,
  savedPaymentMethods,
} from '../../db/schema';
import { auditSystem } from '../../lib/audit';
import { badRequest, notFound } from '../../lib/errors';
import { getSettings } from '../../lib/settings';
import { notify } from '../notifications/service';
import { calendarDateText, clientLink, messageContext, planName } from '../payments/messages';
import {
  toMaintenanceDueDto,
  toTeamMembershipDto,
  type MembershipRow,
  type MembershipView,
} from './dto';
import {
  addDays,
  addMonths,
  firstVisitDue,
  localDate,
  nextVisitDates,
  VISIT_HORIZON_MONTHS,
  visitIntervalMonths,
} from './schedule';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days before the due date the customer is reminded. */
export const MAINTENANCE_REMINDER_DAYS = 14;

/** Job statuses that mean a maintenance visit is already booked. */
const OPEN_JOB_STATUSES = ['unscheduled', 'scheduled', 'en_route', 'in_progress'] as const;

// ---------------------------------------------------------------------------
// Benefits
// ---------------------------------------------------------------------------

/**
 * Status of a started membership as it was on `at`, for pricing: `active`
 * includes the grace days after a failed payment; a membership canceled
 * after `at` still counted on `at`.
 */
export function membershipStatusAt(
  m: MembershipRow,
  at: Date,
  graceDays: number,
): MembershipStatus {
  if (m.status === 'pending' || !m.startedAt) return 'pending';
  if (m.status === 'paused') return 'paused';
  if (m.status === 'canceled' && (!m.canceledAt || m.canceledAt.getTime() <= at.getTime()))
    return 'canceled';
  if (m.pastDueSince && at.getTime() >= m.pastDueSince.getTime() + graceDays * DAY_MS)
    return 'past_due';
  return 'active';
}

export function benefitsActiveAt(m: MembershipRow, at: Date, graceDays: number): boolean {
  return Boolean(
    m.startedAt &&
    m.startedAt.getTime() <= at.getTime() &&
    membershipStatusAt(m, at, graceDays) === 'active',
  );
}

/**
 * The membership that counts for pricing on `at` (Deep Freeze for homes),
 * or null. Used by the invoices module and shown on job/customer screens.
 * `status` is 'active' while benefits apply (grace days included) and
 * 'past_due' once they paused, so the pricing engine stops the discounts.
 */
export async function getPricingMembership(
  db: DbOrTx,
  customerId: string,
  at: Date = new Date(),
): Promise<PricingMembership | null> {
  const rows = await db
    .select()
    .from(memberships)
    .where(
      and(
        eq(memberships.customerId, customerId),
        isNotNull(memberships.startedAt),
        lte(memberships.startedAt, at),
      ),
    );
  if (rows.length === 0) return null;
  const { membershipGraceDays } = await getSettings(db);
  const candidates = rows
    .map((m) => ({ m, status: membershipStatusAt(m, at, membershipGraceDays) }))
    .filter((c) => c.status === 'active' || c.status === 'past_due' || c.status === 'paused');
  if (candidates.length === 0) return null;
  const rank = (c: (typeof candidates)[number]) =>
    (c.status === 'active' ? 0 : 2) + (c.m.plan === 'deep_freeze' ? 0 : 1);
  candidates.sort(
    (a, b) => rank(a) - rank(b) || a.m.startedAt!.getTime() - b.m.startedAt!.getTime(),
  );
  const best = candidates[0]!;
  return { plan: best.m.plan, status: best.status, startedAt: best.m.startedAt! };
}

// ---------------------------------------------------------------------------
// Visit schedule
// ---------------------------------------------------------------------------

/**
 * Keeps the maintenance visits scheduled a year ahead and refreshes
 * nextMaintenanceDue. Idempotent; called on activation, renewals, completed
 * visits and by the daily reminder task.
 */
export async function ensureVisitSchedule(
  tx: DbOrTx,
  membershipId: string,
  now: Date = new Date(),
): Promise<void> {
  const [m] = await tx.select().from(memberships).where(eq(memberships.id, membershipId));
  if (!m) return;
  const { timezone } = await getSettings(tx);
  const today = localDate(now, timezone);
  if (m.startedAt && m.status !== 'canceled') {
    const visits = await tx
      .select({ dueDate: membershipVisits.dueDate })
      .from(membershipVisits)
      .where(eq(membershipVisits.membershipId, m.id))
      .orderBy(asc(membershipVisits.dueDate));
    const start = localDate(m.startedAt, timezone);
    // The first visit (plan-derived, or the one the office chose for a Glacier agreement) anchors the cadence;
    // every existing visit, open or done, suppresses the cadence date it stands in for.
    const anchor = visits[0]?.dueDate ?? firstVisitDue(m.plan, start, m.visitsPerYear);
    const from = start > today ? start : today;
    const dates = nextVisitDates({
      anchor,
      existing: visits.map((v) => v.dueDate),
      today,
      intervalMonths: visitIntervalMonths(m.visitsPerYear),
      horizon: addMonths(from, VISIT_HORIZON_MONTHS),
    });
    if (dates.length > 0) {
      await tx
        .insert(membershipVisits)
        .values(dates.map((dueDate) => ({ membershipId: m.id, dueDate })))
        .onConflictDoNothing();
    }
  }
  await refreshNextMaintenanceDue(tx, m.id);
}

async function refreshNextMaintenanceDue(tx: DbOrTx, membershipId: string): Promise<void> {
  const [next] = await tx
    .select({ dueDate: membershipVisits.dueDate })
    .from(membershipVisits)
    .where(
      and(eq(membershipVisits.membershipId, membershipId), isNull(membershipVisits.completedAt)),
    )
    .orderBy(asc(membershipVisits.dueDate))
    .limit(1);
  await tx
    .update(memberships)
    .set({ nextMaintenanceDue: next?.dueDate ?? null })
    .where(eq(memberships.id, membershipId));
}

/** Removes open visits due on or after `fromDate` that will never happen (membership ended or schedule changed). */
export async function dropOpenVisits(
  tx: DbOrTx,
  membershipId: string,
  fromDate: string,
): Promise<void> {
  await tx
    .delete(membershipVisits)
    .where(
      and(
        eq(membershipVisits.membershipId, membershipId),
        isNull(membershipVisits.completedAt),
        isNull(membershipVisits.jobId),
        gte(membershipVisits.dueDate, fromDate),
      ),
    );
  await refreshNextMaintenanceDue(tx, membershipId);
}

/** Called by the jobs module when a maintenance job under a membership is completed. */
export async function recordMaintenanceVisit(
  db: DbOrTx,
  membershipId: string,
  jobId: string,
): Promise<void> {
  const [m] = await db.select().from(memberships).where(eq(memberships.id, membershipId));
  if (!m) return;
  const [done] = await db
    .select({ id: membershipVisits.id })
    .from(membershipVisits)
    .where(
      and(
        eq(membershipVisits.membershipId, membershipId),
        eq(membershipVisits.jobId, jobId),
        isNotNull(membershipVisits.completedAt),
      ),
    );
  if (done) return;

  const now = new Date();
  const open = await db
    .select()
    .from(membershipVisits)
    .where(
      and(eq(membershipVisits.membershipId, membershipId), isNull(membershipVisits.completedAt)),
    )
    .orderBy(asc(membershipVisits.dueDate));
  const target =
    open.find((v) => v.jobId === jobId) ?? open.find((v) => v.jobId === null) ?? open[0];
  if (target) {
    await db
      .update(membershipVisits)
      .set({ completedAt: now, jobId })
      .where(eq(membershipVisits.id, target.id));
  } else {
    // An extra visit beyond the schedule: keep it in the history.
    const { timezone } = await getSettings(db);
    await db
      .insert(membershipVisits)
      .values({ membershipId, dueDate: localDate(now, timezone), jobId, completedAt: now })
      .onConflictDoUpdate({
        target: [membershipVisits.membershipId, membershipVisits.dueDate],
        set: { completedAt: now, jobId },
      });
  }
  await db
    .update(memberships)
    .set({ lastMaintenanceAt: now })
    .where(eq(memberships.id, membershipId));
  await ensureVisitSchedule(db, membershipId, now);
  await auditSystem(db, 'system', {
    action: 'membership.visit_completed',
    entityType: 'membership',
    entityId: membershipId,
    metadata: { jobId, visitId: target?.id ?? null },
  });
}

// ---------------------------------------------------------------------------
// Maintenance due and reminders
// ---------------------------------------------------------------------------

interface DueCandidate {
  visit: typeof membershipVisits.$inferSelect;
  membership: MembershipRow;
  customerName: string;
  property: typeof properties.$inferSelect | null;
}

/**
 * Open visits due on or before `until` with no job yet, for memberships whose
 * benefits apply. A booked maintenance job (not completed or canceled) under
 * the membership covers its earliest open visit.
 */
async function visitsDueWithoutJob(db: DbOrTx, until: string, now: Date): Promise<DueCandidate[]> {
  const { membershipGraceDays } = await getSettings(db);
  const rows = await db
    .select({
      visit: membershipVisits,
      membership: memberships,
      customerName: sql<string>`coalesce(nullif(${customers.firstName}, ''), ${customers.displayName})`,
      property: properties,
    })
    .from(membershipVisits)
    .innerJoin(memberships, eq(memberships.id, membershipVisits.membershipId))
    .innerJoin(customers, eq(customers.id, memberships.customerId))
    .leftJoin(properties, eq(properties.id, memberships.propertyId))
    .where(
      and(
        isNull(membershipVisits.completedAt),
        isNull(membershipVisits.jobId),
        lte(membershipVisits.dueDate, until),
        inArray(memberships.status, ['active', 'past_due']),
      ),
    )
    .orderBy(asc(membershipVisits.dueDate));
  const eligible = rows.filter((r) => benefitsActiveAt(r.membership, now, membershipGraceDays));
  if (eligible.length === 0) return [];

  const membershipIds = [...new Set(eligible.map((r) => r.membership.id))];
  const booked = await db
    .select({ membershipId: jobs.membershipId })
    .from(jobs)
    .where(
      and(inArray(jobs.membershipId, membershipIds), inArray(jobs.status, [...OPEN_JOB_STATUSES])),
    );
  const bookedCount = new Map<string, number>();
  for (const b of booked)
    if (b.membershipId) bookedCount.set(b.membershipId, (bookedCount.get(b.membershipId) ?? 0) + 1);

  const out: DueCandidate[] = [];
  for (const r of eligible) {
    const covered = bookedCount.get(r.membership.id) ?? 0;
    if (covered > 0) {
      bookedCount.set(r.membership.id, covered - 1);
      continue;
    }
    out.push(r);
  }
  return out;
}

/** Office list: maintenance visits due in the next `days` days (overdue included) without a job. */
export async function maintenanceDue(
  db: DbOrTx,
  days: number,
  now: Date = new Date(),
): Promise<MaintenanceDueDto[]> {
  const { timezone } = await getSettings(db);
  const today = localDate(now, timezone);
  const rows = await visitsDueWithoutJob(db, addDays(today, days), now);
  return rows.map((r) => toMaintenanceDueDto({ ...r, today }));
}

/**
 * Worker task: queues `maintenance_due` reminders for membership visits due
 * soon that have no job yet (deduplicated). Returns how many were queued.
 */
export async function generateMaintenanceReminders(
  db: DbOrTx,
  now: Date = new Date(),
): Promise<number> {
  const { timezone } = await getSettings(db);
  // Keep every running membership's schedule topped up (Glacier has no billing events to do it).
  const running = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(inArray(memberships.status, ['active', 'past_due']), isNotNull(memberships.startedAt)),
    );
  for (const m of running) await ensureVisitSchedule(db, m.id, now);

  const today = localDate(now, timezone);
  const due = (
    await visitsDueWithoutJob(db, addDays(today, MAINTENANCE_REMINDER_DAYS), now)
  ).filter((r) => r.visit.reminderSentAt === null);
  let queued = 0;
  for (const r of due) {
    await db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(membershipVisits)
        .set({ reminderSentAt: now })
        .where(and(eq(membershipVisits.id, r.visit.id), isNull(membershipVisits.reminderSentAt)))
        .returning({ id: membershipVisits.id });
      if (!claimed) return;
      const ctx = await messageContext(tx, r.membership.customerId);
      await notify(tx, {
        key: 'maintenance_due',
        customerId: r.membership.customerId,
        vars: {
          customerName: ctx.customerName,
          planName: planName(r.membership.plan),
          dueDate: calendarDateText(ctx, r.visit.dueDate),
          link: clientLink(BILLING_CLIENT_PATHS.membership(r.membership.id)),
        },
        dedupeKey: `maintenance_due:${r.visit.id}`,
        related: { type: 'membership', id: r.membership.id },
      });
      queued += 1;
    });
  }
  return queued;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** Rows + property, payment method and visits, with benefits computed for `now`. */
export async function loadViews(
  db: DbOrTx,
  rows: MembershipRow[],
  now: Date = new Date(),
): Promise<MembershipView[]> {
  if (rows.length === 0) return [];
  const { membershipGraceDays } = await getSettings(db);
  const ids = rows.map((r) => r.id);
  const propertyIds = [
    ...new Set(rows.map((r) => r.propertyId).filter((x): x is string => x !== null)),
  ];
  const methodIds = [
    ...new Set(rows.map((r) => r.savedPaymentMethodId).filter((x): x is string => x !== null)),
  ];
  const [visits, props, methods] = await Promise.all([
    db
      .select()
      .from(membershipVisits)
      .where(inArray(membershipVisits.membershipId, ids))
      .orderBy(asc(membershipVisits.dueDate)),
    propertyIds.length
      ? db.select().from(properties).where(inArray(properties.id, propertyIds))
      : Promise.resolve([]),
    methodIds.length
      ? db.select().from(savedPaymentMethods).where(inArray(savedPaymentMethods.id, methodIds))
      : Promise.resolve([]),
  ]);
  return rows.map((row) => ({
    row,
    property: props.find((p) => p.id === row.propertyId) ?? null,
    paymentMethod: methods.find((p) => p.id === row.savedPaymentMethodId) ?? null,
    visits: visits.filter((v) => v.membershipId === row.id),
    benefitsActive: benefitsActiveAt(row, now, membershipGraceDays),
  }));
}

export async function loadView(db: DbOrTx, row: MembershipRow): Promise<MembershipView> {
  const [view] = await loadViews(db, [row]);
  return view!;
}

/** A membership of this customer (another customer's is "not found"). */
export async function getCustomerMembership(
  db: DbOrTx,
  customerId: string,
  membershipId: string,
): Promise<MembershipRow> {
  const [row] = await db
    .select()
    .from(memberships)
    .where(and(eq(memberships.id, membershipId), eq(memberships.customerId, customerId)));
  if (!row) throw notFound('Membership');
  return row;
}

export async function getMembershipRow(db: DbOrTx, membershipId: string): Promise<MembershipRow> {
  const [row] = await db.select().from(memberships).where(eq(memberships.id, membershipId));
  if (!row) throw notFound('Membership');
  return row;
}

export async function listCustomerMemberships(
  db: DbOrTx,
  customerId: string,
): Promise<MembershipView[]> {
  const rows = await db
    .select()
    .from(memberships)
    .where(eq(memberships.customerId, customerId))
    .orderBy(desc(memberships.createdAt));
  return loadViews(db, rows);
}

export async function teamMembershipDto(
  db: DbOrTx,
  row: MembershipRow,
): Promise<TeamMembershipDto> {
  const [customer] = await db
    .select({ displayName: customers.displayName })
    .from(customers)
    .where(eq(customers.id, row.customerId));
  return toTeamMembershipDto(await loadView(db, row), customer?.displayName ?? '');
}

function encodeCursor(row: { createdAt: Date; id: string }): string {
  return Buffer.from(`${row.createdAt.toISOString()}|${row.id}`).toString('base64url');
}

function decodeCursor(cursor: string | undefined): { createdAt: Date; id: string } | null {
  if (!cursor) return null;
  const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const createdAt = new Date(at ?? '');
  if (!id || Number.isNaN(createdAt.getTime()) || !/^[0-9a-f-]{36}$/.test(id))
    throw badRequest('Invalid cursor');
  return { createdAt, id };
}

export async function listTeamMemberships(
  db: Database,
  query: MembershipListQuery,
): Promise<Page<TeamMembershipDto>> {
  const where: SQL[] = [];
  if (query.status) where.push(eq(memberships.status, query.status));
  if (query.plan) where.push(eq(memberships.plan, query.plan));
  if (query.customerId) where.push(eq(memberships.customerId, query.customerId));
  const cursor = decodeCursor(query.cursor);
  if (cursor) {
    where.push(
      or(
        lt(memberships.createdAt, cursor.createdAt),
        and(eq(memberships.createdAt, cursor.createdAt), lt(memberships.id, cursor.id)),
      )!,
    );
  }
  const rows = await db
    .select({ membership: memberships, customerName: customers.displayName })
    .from(memberships)
    .innerJoin(customers, eq(customers.id, memberships.customerId))
    .where(and(...where))
    .orderBy(desc(memberships.createdAt), desc(memberships.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const views = await loadViews(
    db,
    page.map((r) => r.membership),
  );
  const last = page[page.length - 1];
  return {
    items: views.map((v, i) => toTeamMembershipDto(v, page[i]!.customerName)),
    nextCursor: rows.length > query.limit && last ? encodeCursor(last.membership) : null,
  };
}
