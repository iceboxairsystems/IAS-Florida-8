/**
 * Invoice response mappers. Costs and margins only with `includeCosts`
 * (owner); internal notes and pricing inputs only with `includeInternal` (staff).
 */
import {
  invoiceNumberLabel,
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

/** Invoices are due on receipt; they count as overdue one full day after the due date. */
export const OVERDUE_GRACE_MS = 24 * 60 * 60 * 1000;

export function isOverdue(
  invoice: Pick<InvoiceRow, 'status' | 'dueAt' | 'totalCents' | 'amountPaidCents'>,
  now: Date,
): boolean {
  return (
    (invoice.status === 'open' || invoice.status === 'partially_paid') &&
    invoice.dueAt !== null &&
    invoice.dueAt.getTime() + OVERDUE_GRACE_MS < now.getTime() &&
    balanceOf(invoice) > 0
  );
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
    overdue: isOverdue(invoice, options.now),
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
    overdue: isOverdue(invoice, now),
    totalCents: invoice.totalCents,
    amountPaidCents: invoice.amountPaidCents,
    balanceCents: balanceOf(invoice),
    createdAt: invoice.createdAt.toISOString(),
  };
}
