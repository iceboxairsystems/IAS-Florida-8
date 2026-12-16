/**
 * Invoice response mappers. Costs and margins only with `includeCosts`
 * (owner); internal notes and pricing inputs only with `includeInternal` (staff).
 */
import {
  DEFAULT_SETTINGS,
  invoiceNumberLabel,
  toLocal,
  type AppliedRule,
  type AppliedRuleCode,
  type InvoiceDto,
  type InvoiceSummaryDto,
} from '@ias/shared';
import type { customers, invoiceLines, invoices, properties } from '../../db/schema';

export type InvoiceRow = typeof invoices.$inferSelect;
export type InvoiceLineRow = typeof invoiceLines.$inferSelect;

export interface InvoiceDtoOptions {
  includeCosts: boolean;
  includeInternal: boolean;
  now: Date;
  /** Business time zone: "days overdue" counts local calendar days (defaults to the business default). */
  timeZone?: string;
}

export interface InvoiceBundle {
  invoice: InvoiceRow;
  lines: InvoiceLineRow[];
  customer: Pick<typeof customers.$inferSelect, 'id' | 'displayName' | 'companyName' | 'language'>;
  property: Pick<
    typeof properties.$inferSelect,
    'id' | 'line1' | 'line2' | 'city' | 'state' | 'zip'
  > | null;
  jobNumber: number | null;
  estimateNumber: number | null;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export function balanceOf(
  invoice: Pick<InvoiceRow, 'totalCents' | 'amountPaidCents' | 'status'>,
): number {
  if (invoice.status === 'void') return 0;
  return Math.max(0, invoice.totalCents - invoice.amountPaidCents);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole calendar days from `a` to `b` in `timeZone` (YYYY-MM-DD arithmetic, so DST never adds a day). */
function localDaysBetween(a: Date, b: Date, timeZone: string): number {
  const toUtcMidnight = (d: Date) => {
    const [y, m, day] = toLocal(d, timeZone).date.split('-').map(Number);
    return Date.UTC(y!, m! - 1, day!);
  };
  return Math.round((toUtcMidnight(b) - toUtcMidnight(a)) / DAY_MS);
}

/**
 * Invoices are due on receipt. The day after the due date (business time zone) an unpaid balance is
 * one day overdue; this number is the single source for the "Overdue" badge, "N days overdue" and
 * the aging buckets in every app. 0 when paid, void, draft or not yet past due.
 */
export function overdueDays(
  invoice: Pick<InvoiceRow, 'status' | 'dueAt' | 'totalCents' | 'amountPaidCents'>,
  now: Date,
  timeZone: string = DEFAULT_SETTINGS.timezone,
): number {
  if (invoice.status !== 'open' && invoice.status !== 'partially_paid') return 0;
  if (invoice.dueAt === null || balanceOf(invoice) <= 0) return 0;
  return Math.max(0, localDaysBetween(invoice.dueAt, now, timeZone));
}

export function isOverdue(
  invoice: Pick<InvoiceRow, 'status' | 'dueAt' | 'totalCents' | 'amountPaidCents'>,
  now: Date,
  timeZone: string = DEFAULT_SETTINGS.timezone,
): boolean {
  return overdueDays(invoice, now, timeZone) > 0;
}

function rulesOf(value: unknown): AppliedRule[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (r): r is { code: string; amountCents?: number } =>
        Boolean(r) && typeof (r as { code?: unknown }).code === 'string',
    )
    .map((r) => ({
      code: r.code as AppliedRuleCode,
      ...(typeof r.amountCents === 'number' ? { amountCents: r.amountCents } : {}),
    }));
}

export function toInvoiceDto(bundle: InvoiceBundle, options: InvoiceDtoOptions): InvoiceDto {
  const { invoice } = bundle;
  const preTax = Math.max(0, invoice.itemsCents + invoice.feesCents - invoice.discountCents);
  return {
    id: invoice.id,
    number: invoice.number,
    numberLabel: invoiceNumberLabel(invoice.number),
    status: invoice.status,
    customer: {
      id: bundle.customer.id,
      displayName: bundle.customer.displayName,
      companyName: bundle.customer.companyName,
      language: bundle.customer.language,
    },
    property: bundle.property
      ? {
          id: bundle.property.id,
          line1: bundle.property.line1,
          line2: bundle.property.line2,
          city: bundle.property.city,
          state: bundle.property.state,
          zip: bundle.property.zip,
        }
      : null,
    jobId: invoice.jobId,
    jobNumber: bundle.jobNumber,
    estimateId: invoice.estimateId,
    estimateNumber: bundle.estimateNumber,
    issuedAt: iso(invoice.issuedAt),
    dueAt: iso(invoice.dueAt),
    paidAt: iso(invoice.paidAt),
    overdue: isOverdue(invoice, options.now, options.timeZone),
    daysOverdue: overdueDays(invoice, options.now, options.timeZone),
    itemsCents: invoice.itemsCents,
    feesCents: invoice.feesCents,
    discountCents: invoice.discountCents,
    taxableBaseCents: invoice.taxableBaseCents,
    taxRateBps: invoice.taxRateBps,
    taxCents: invoice.taxCents,
    totalCents: invoice.totalCents,
    amountPaidCents: invoice.amountPaidCents,
    balanceCents: balanceOf(invoice),
    appliedRules: rulesOf(invoice.appliedRules),
    lines: [...bundle.lines]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((l) => ({
        id: l.id,
        kind: l.kind,
        description: l.description,
        quantity: l.quantity,
        unitPriceCents: l.unitPriceCents,
        amountCents: l.amountCents,
        taxable: l.taxable,
        automatic: l.automatic,
        sortOrder: l.sortOrder,
        ...(options.includeCosts ? { unitCostCents: l.unitCostCents } : {}),
      })),
    customerNote: invoice.customerNote,
    lastSentAt: iso(invoice.lastSentAt),
    voidedAt: iso(invoice.voidedAt),
    voidReason: invoice.voidReason,
    ...(options.includeInternal
      ? {
          internalNotes: invoice.internalNotes,
          pricingContext: (invoice.pricingContext as Record<string, unknown> | null) ?? null,
        }
      : {}),
    ...(options.includeCosts
      ? {
          costCents: invoice.costCents,
          marginCents: invoice.costCents === null ? null : preTax - invoice.costCents,
        }
      : {}),
    createdAt: invoice.createdAt.toISOString(),
    updatedAt: invoice.updatedAt.toISOString(),
  };
}

export function toInvoiceSummaryDto(
  row: { invoice: InvoiceRow; customerName: string; jobNumber: number | null },
  now: Date,
  timeZone: string = DEFAULT_SETTINGS.timezone,
): InvoiceSummaryDto {
  const { invoice } = row;
  return {
    id: invoice.id,
    number: invoice.number,
    numberLabel: invoiceNumberLabel(invoice.number),
    status: invoice.status,
    customerId: invoice.customerId,
    customerName: row.customerName,
    jobId: invoice.jobId,
    jobNumber: row.jobNumber,
    issuedAt: iso(invoice.issuedAt),
    dueAt: iso(invoice.dueAt),
    paidAt: iso(invoice.paidAt),
    overdue: isOverdue(invoice, now, timeZone),
    daysOverdue: overdueDays(invoice, now, timeZone),
    totalCents: invoice.totalCents,
    amountPaidCents: invoice.amountPaidCents,
    balanceCents: balanceOf(invoice),
    createdAt: invoice.createdAt.toISOString(),
  };
}
