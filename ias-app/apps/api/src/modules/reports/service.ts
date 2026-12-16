/**
 * Owner reports: sales, collections, unpaid balances, jobs, estimate
 * conversion and memberships, plus spreadsheet exports of everything.
 * Date ranges are local calendar dates in the business time zone.
 */
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  notInArray,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm';
import {
  INVOICE_AGING_BUCKETS,
  type InvoiceAgingBucket,
  type JobType,
  type MembershipPlan,
  type PaymentMethodKind,
  type ReportExportDataset,
  type ReportSummaryDto,
} from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import {
  customers,
  estimateOptions,
  estimates,
  invoiceLines,
  invoices,
  jobAssignments,
  jobs,
  memberships,
  payments,
  properties,
  staffUsers,
} from '../../db/schema';
import { getSettings } from '../../lib/settings';
import { asSnapshot } from '../estimates/document';
import { balanceOf, overdueDays } from '../invoices/dto';
import { exportPriceBookCsv } from '../pricebook/service';
import { toCsv } from './csv';
import { localRange, startOfLocalDay, addDays, type UtcRange } from './dates';
import {
  customersCsv,
  estimatesCsv,
  invoiceLinesCsv,
  invoicesCsv,
  jobsCsv,
  paymentsCsv,
  toReportSummaryDto,
  type CsvTable,
} from './dto';

const bigint = (expr: SQL) => sql<number>`coalesce(${expr}, 0)::bigint`.mapWith(Number);

function agingBucket(days: number): InvoiceAgingBucket {
  if (days <= 30) return '0_30';
  if (days <= 60) return '31_60';
  if (days <= 90) return '61_90';
  return '90_plus';
}

/** Monthly value of a membership price for its billing interval. */
export function monthlyValueCents(priceCents: number, interval: string): number {
  switch (interval) {
    case 'quarter':
      return Math.round(priceCents / 3);
    case 'year':
      return Math.round(priceCents / 12);
    default:
      return priceCents;
  }
}

export async function reportSummary(
  db: DbOrTx,
  query: { from?: string; to?: string },
  now = new Date(),
): Promise<ReportSummaryDto> {
  const settings = await getSettings(db);
  const range = localRange(settings.timezone, query.from, query.to, now);
  const inRange = (column: AnyColumn) => and(gte(column, range.start), lt(column, range.end))!;

  // Sales: invoices issued in the range.
  const [invoiced] = await db
    .select({
      count: count(),
      totalCents: bigint(sql`sum(${invoices.totalCents})`),
      itemsCents: bigint(sql`sum(${invoices.itemsCents})`),
      feesCents: bigint(sql`sum(${invoices.feesCents})`),
      discountCents: bigint(sql`sum(${invoices.discountCents})`),
      taxCents: bigint(sql`sum(${invoices.taxCents})`),
    })
    .from(invoices)
    .where(and(notInArray(invoices.status, ['draft', 'void']), inRange(invoices.issuedAt)));

  // Collections: money received in the range, net of refunds. A payment refunded in full no longer
  // counts as money collected (same rule as the "net" column of the payments export).
  const receivedAt = sql`coalesce(${payments.receivedAt}, ${payments.createdAt})`;
  const collectedRows = await db
    .select({
      method: payments.method,
      count: count(),
      amountCents: bigint(sql`sum(${payments.amountCents} - ${payments.refundedCents})`),
    })
    .from(payments)
    .where(
      and(
        inArray(payments.status, ['succeeded', 'refunded']),
        sql`${payments.amountCents} - ${payments.refundedCents} > 0`,
        gte(receivedAt, range.start),
        lt(receivedAt, range.end),
      ),
    )
    .groupBy(payments.method)
    .orderBy(asc(payments.method));

  // Unpaid balances today, by days past due.
  const unpaid = await db
    .select({
      totalCents: invoices.totalCents,
      amountPaidCents: invoices.amountPaidCents,
      status: invoices.status,
      dueAt: invoices.dueAt,
      issuedAt: invoices.issuedAt,
      createdAt: invoices.createdAt,
    })
    .from(invoices)
    .where(inArray(invoices.status, ['open', 'partially_paid']));
  const aging = new Map<InvoiceAgingBucket, { count: number; balanceCents: number }>(
    INVOICE_AGING_BUCKETS.map((b) => [b, { count: 0, balanceCents: 0 }]),
  );
  let outstandingCount = 0;
  let outstandingCents = 0;
  for (const inv of unpaid) {
    const balance = balanceOf(inv);
    if (balance <= 0) continue;
    // Calendar days past due in the business time zone: the same number the invoice DTOs carry.
    const bucket = aging.get(agingBucket(overdueDays(inv, now, settings.timezone)))!;
    bucket.count += 1;
    bucket.balanceCents += balance;
    outstandingCount += 1;
    outstandingCents += balance;
  }

  // Jobs completed in the range.
  const completedInRange = and(eq(jobs.status, 'completed'), inRange(jobs.completedAt))!;
  const byType = await db
    .select({ type: jobs.type, count: count() })
    .from(jobs)
    .where(completedInRange)
    .groupBy(jobs.type)
    .orderBy(desc(count()));
  const byTechnician = await db
    .select({ staffUserId: staffUsers.id, name: staffUsers.name, count: count() })
    .from(jobs)
    .innerJoin(jobAssignments, eq(jobAssignments.jobId, jobs.id))
    .innerJoin(staffUsers, eq(staffUsers.id, jobAssignments.staffUserId))
    .where(completedInRange)
    .groupBy(staffUsers.id, staffUsers.name)
    .orderBy(desc(count()), asc(staffUsers.name));

  // Estimates sent in the range and what became of them.
  const sentRows = await db
    .select({
      status: estimates.status,
      locked: estimates.locked,
      snapshot: estimates.snapshot,
    })
    .from(estimates)
    .where(and(isNotNull(estimates.sentAt), inRange(estimates.sentAt)));
  let approved = 0;
  let declined = 0;
  let approvedValueCents = 0;
  for (const row of sentRows) {
    if (row.status === 'approved' && row.locked) {
      approved += 1;
      const snapshot = asSnapshot(row.snapshot);
      const chosen = snapshot?.options.find((o) => o.id === snapshot.chosenOptionId);
      approvedValueCents += chosen?.pricing.totalCents ?? 0;
    } else if (row.status === 'declined') declined += 1;
  }

  // Active memberships and monthly recurring revenue.
  const activeMemberships = await db
    .select({
      plan: memberships.plan,
      priceCents: memberships.priceCents,
      interval: memberships.billingInterval,
    })
    .from(memberships)
    .where(eq(memberships.status, 'active'));
  const plans = new Map<MembershipPlan, { active: number; mrrCents: number }>();
  for (const m of activeMemberships) {
    const entry = plans.get(m.plan) ?? { active: 0, mrrCents: 0 };
    entry.active += 1;
    entry.mrrCents += monthlyValueCents(m.priceCents, m.interval);
    plans.set(m.plan, entry);
  }

  const collectedTotal = collectedRows.reduce((s, r) => s + r.amountCents, 0);
  return toReportSummaryDto({
    range: { from: range.from, to: range.to, timezone: settings.timezone },
    invoiced: {
      count: invoiced?.count ?? 0,
      totalCents: invoiced?.totalCents ?? 0,
      itemsCents: invoiced?.itemsCents ?? 0,
      feesCents: invoiced?.feesCents ?? 0,
      discountCents: invoiced?.discountCents ?? 0,
      taxCents: invoiced?.taxCents ?? 0,
    },
    collected: {
      count: collectedRows.reduce((s, r) => s + r.count, 0),
      totalCents: collectedTotal,
      byMethod: collectedRows.map((r) => ({
        method: r.method as PaymentMethodKind,
        count: r.count,
        amountCents: r.amountCents,
      })),
    },
    outstanding: {
      count: outstandingCount,
      balanceCents: outstandingCents,
      aging: INVOICE_AGING_BUCKETS.map((bucket) => ({ bucket, ...aging.get(bucket)! })),
    },
    jobs: {
      completed: byType.reduce((s, r) => s + r.count, 0),
      byType: byType.map((r) => ({ type: r.type as JobType, count: r.count })),
      byTechnician: byTechnician.map((r) => ({
        staffUserId: r.staffUserId,
        name: r.name,
        count: r.count,
      })),
    },
    estimates: {
      sent: sentRows.length,
      approved,
      declined,
      conversionRateBps: sentRows.length ? Math.round((approved / sentRows.length) * 10_000) : 0,
      approvedValueCents,
    },
    memberships: {
      active: activeMemberships.length,
      mrrCents: [...plans.values()].reduce((s, p) => s + p.mrrCents, 0),
      byPlan: [...plans.entries()].map(([plan, v]) => ({
        plan,
        active: v.active,
        mrrCents: v.mrrCents,
      })),
    },
  });
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export interface ExportOptions {
  from?: string;
  to?: string;
  unpaid?: boolean;
  includeCosts: boolean;
  now?: Date;
}

/** Optional [start, end) bounds for a dataset's date column. */
function bounds(
  timeZone: string,
  from?: string,
  to?: string,
): Pick<UtcRange, 'start' | 'end'> | null {
  if (!from && !to) return null;
  return {
    start: from ? startOfLocalDay(from, timeZone) : new Date(0),
    end: to ? startOfLocalDay(addDays(to, 1), timeZone) : new Date(8_640_000_000_000_000),
  };
}

function within(column: SQL, range: Pick<UtcRange, 'start' | 'end'> | null): SQL | undefined {
  return range ? and(gte(column, range.start), lt(column, range.end)) : undefined;
}

async function customersTable(
  db: DbOrTx,
  range: Pick<UtcRange, 'start' | 'end'> | null,
): Promise<CsvTable> {
  const rows = await db
    .select()
    .from(customers)
    .where(within(sql`${customers.createdAt}`, range))
    .orderBy(asc(customers.displayName), asc(customers.id));
  const props = rows.length
    ? await db
        .select()
        .from(properties)
        .where(
          inArray(
            properties.customerId,
            rows.map((r) => r.id),
          ),
        )
        .orderBy(desc(properties.isBilling), asc(properties.createdAt))
    : [];
  return customersCsv(
    rows.map((customer) => {
      const own = props.filter((p) => p.customerId === customer.id && !p.archivedAt);
      return { customer, property: own[0] ?? null, propertyCount: own.length };
    }),
  );
}

async function jobsTable(
  db: DbOrTx,
  range: Pick<UtcRange, 'start' | 'end'> | null,
): Promise<CsvTable> {
  const rows = await db
    .select({ job: jobs, customerName: customers.displayName, property: properties })
    .from(jobs)
    .innerJoin(customers, eq(customers.id, jobs.customerId))
    .leftJoin(properties, eq(properties.id, jobs.propertyId))
    .where(
      within(sql`coalesce(${jobs.completedAt}, ${jobs.scheduledStart}, ${jobs.createdAt})`, range),
    )
    .orderBy(asc(jobs.number));
  const techs = rows.length
    ? await db
        .select({ jobId: jobAssignments.jobId, name: staffUsers.name })
        .from(jobAssignments)
        .innerJoin(staffUsers, eq(staffUsers.id, jobAssignments.staffUserId))
        .where(
          inArray(
            jobAssignments.jobId,
            rows.map((r) => r.job.id),
          ),
        )
        .orderBy(desc(jobAssignments.isLead), asc(staffUsers.name))
    : [];
  return jobsCsv(
    rows.map((r) => ({
      job: r.job,
      customerName: r.customerName,
      property: r.property,
      technicians: techs.filter((t) => t.jobId === r.job.id).map((t) => t.name),
    })),
  );
}

async function estimatesTable(
  db: DbOrTx,
  range: Pick<UtcRange, 'start' | 'end'> | null,
  now: Date,
): Promise<CsvTable> {
  const rows = await db
    .select({ estimate: estimates, customerName: customers.displayName, jobNumber: jobs.number })
    .from(estimates)
    .innerJoin(customers, eq(customers.id, estimates.customerId))
    .leftJoin(jobs, eq(jobs.id, estimates.jobId))
    .where(within(sql`${estimates.createdAt}`, range))
    .orderBy(asc(estimates.number));
  const optionCounts = rows.length
    ? await db
        .select({ estimateId: estimateOptions.estimateId, count: count() })
        .from(estimateOptions)
        .where(
          inArray(
            estimateOptions.estimateId,
            rows.map((r) => r.estimate.id),
          ),
        )
        .groupBy(estimateOptions.estimateId)
    : [];
  return estimatesCsv(
    rows.map((r) => {
      const snapshot = r.estimate.locked ? asSnapshot(r.estimate.snapshot) : null;
      const chosen = snapshot?.options.find((o) => o.id === snapshot.chosenOptionId) ?? null;
      return {
        estimate: r.estimate,
        customerName: r.customerName,
        jobNumber: r.jobNumber,
        optionCount: optionCounts.find((c) => c.estimateId === r.estimate.id)?.count ?? 0,
        approvedOptionName: chosen?.name ?? null,
        approvedTotalCents: chosen?.pricing.totalCents ?? null,
      };
    }),
    now,
  );
}

function invoiceConditions(
  range: Pick<UtcRange, 'start' | 'end'> | null,
  unpaid: boolean | undefined,
): SQL | undefined {
  return and(
    within(sql`coalesce(${invoices.issuedAt}, ${invoices.createdAt})`, range),
    unpaid ? inArray(invoices.status, ['open', 'partially_paid']) : undefined,
  );
}

async function invoicesTable(
  db: DbOrTx,
  range: Pick<UtcRange, 'start' | 'end'> | null,
  options: ExportOptions,
  now: Date,
): Promise<CsvTable> {
  const rows = await db
    .select({
      invoice: invoices,
      customerName: customers.displayName,
      jobNumber: jobs.number,
      estimateNumber: estimates.number,
    })
    .from(invoices)
    .innerJoin(customers, eq(customers.id, invoices.customerId))
    .leftJoin(jobs, eq(jobs.id, invoices.jobId))
    .leftJoin(estimates, eq(estimates.id, invoices.estimateId))
    .where(invoiceConditions(range, options.unpaid))
    .orderBy(asc(invoices.number));
  const { timezone } = await getSettings(db);
  return invoicesCsv(rows, { includeCosts: options.includeCosts, now, timeZone: timezone });
}

async function invoiceLinesTable(
  db: DbOrTx,
  range: Pick<UtcRange, 'start' | 'end'> | null,
  options: ExportOptions,
): Promise<CsvTable> {
  const rows = await db
    .select({ line: invoiceLines, invoice: invoices, customerName: customers.displayName })
    .from(invoiceLines)
    .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
    .innerJoin(customers, eq(customers.id, invoices.customerId))
    .where(invoiceConditions(range, options.unpaid))
    .orderBy(asc(invoices.number), asc(invoiceLines.sortOrder));
  return invoiceLinesCsv(rows, { includeCosts: options.includeCosts });
}

async function paymentsTable(
  db: DbOrTx,
  range: Pick<UtcRange, 'start' | 'end'> | null,
): Promise<CsvTable> {
  const rows = await db
    .select({
      payment: payments,
      customerName: customers.displayName,
      invoiceNumber: invoices.number,
    })
    .from(payments)
    .innerJoin(customers, eq(customers.id, payments.customerId))
    .leftJoin(invoices, eq(invoices.id, payments.invoiceId))
    .where(within(sql`coalesce(${payments.receivedAt}, ${payments.createdAt})`, range))
    .orderBy(asc(sql`coalesce(${payments.receivedAt}, ${payments.createdAt})`), asc(payments.id));
  return paymentsCsv(rows);
}

/** One dataset as a CSV document (UTF-8 with BOM, formulas neutralized). */
export async function exportDataset(
  db: DbOrTx,
  dataset: ReportExportDataset,
  options: ExportOptions,
): Promise<string> {
  const settings = await getSettings(db);
  const timeZone = settings.timezone;
  const now = options.now ?? new Date();
  if (dataset === 'pricebook')
    return exportPriceBookCsv(db, { includeCosts: options.includeCosts, active: 'all', timeZone });
  const range = bounds(timeZone, options.from, options.to);
  let table: CsvTable;
  switch (dataset) {
    case 'customers':
      table = await customersTable(db, range);
      break;
    case 'jobs':
      table = await jobsTable(db, range);
      break;
    case 'estimates':
      table = await estimatesTable(db, range, now);
      break;
    case 'invoices':
      table = await invoicesTable(db, range, options, now);
      break;
    case 'invoice-lines':
      table = await invoiceLinesTable(db, range, options);
      break;
    case 'payments':
      table = await paymentsTable(db, range);
      break;
  }
  return toCsv(table.header, table.rows, { timeZone });
}
