/**
 * Spreadsheet row mappers: each export lists its columns explicitly, so a new
 * database column (a token, a cost) never leaks into a file by accident.
 * Cost and margin columns exist only when the caller may see costs.
 */
import {
  formatUsPhone,
  APPLIED_RULE_LABELS,
  estimateNumberLabel,
  invoiceNumberLabel,
  type AppliedRuleCode,
  type ReportSummaryDto,
} from '@ias/shared';
import type {
  customers,
  estimates,
  invoiceLines,
  invoices,
  jobs,
  payments,
  properties,
} from '../../db/schema';
import { centsToDollars, type CsvCell } from './csv';
import { effectiveStatus } from '../estimates/dto';
import { balanceOf, isOverdue } from '../invoices/dto';

type CustomerRow = typeof customers.$inferSelect;
type PropertyRow = typeof properties.$inferSelect;
type JobRow = typeof jobs.$inferSelect;
type EstimateRow = typeof estimates.$inferSelect;
type InvoiceRow = typeof invoices.$inferSelect;
type InvoiceLineRow = typeof invoiceLines.$inferSelect;
type PaymentRow = typeof payments.$inferSelect;

export interface CsvTable {
  header: string[];
  rows: CsvCell[][];
}

const jobLabel = (n: number | null | undefined) => (n ? `J-${n}` : null);

function address(
  p: Pick<PropertyRow, 'line1' | 'line2' | 'city' | 'state' | 'zip'> | null | undefined,
): string | null {
  if (!p) return null;
  return `${p.line1}${p.line2 ? `, ${p.line2}` : ''}, ${p.city}, ${p.state} ${p.zip}`;
}

export function customersCsv(
  rows: { customer: CustomerRow; property: PropertyRow | null; propertyCount: number }[],
): CsvTable {
  return {
    header: [
      'customer_id',
      'type',
      'status',
      'name',
      'company',
      'first_name',
      'last_name',
      'phone',
      'email',
      'language',
      'sms_consent',
      'sms_consent_at',
      'email_opt_out',
      'address',
      'county',
      'addresses',
      'internal_notes',
      'created_at',
    ],
    rows: rows.map(({ customer: c, property, propertyCount }) => [
      c.id,
      c.type,
      c.status,
      c.displayName,
      c.companyName,
      c.firstName,
      c.lastName,
      c.phone ? formatUsPhone(c.phone) : null,
      c.email,
      c.language,
      c.smsConsent,
      c.smsConsentAt,
      c.emailOptOut,
      address(property),
      property?.county ?? null,
      propertyCount,
      c.internalNotes,
      c.createdAt,
    ]),
  };
}

export function jobsCsv(
  rows: {
    job: JobRow;
    customerName: string;
    property: PropertyRow | null;
    technicians: string[];
  }[],
): CsvTable {
  return {
    header: [
      'job',
      'status',
      'type',
      'summary',
      'customer',
      'address',
      'scheduled_start',
      'scheduled_end',
      'started_at',
      'completed_at',
      'canceled_at',
      'technicians',
      'diagnostic_visit',
      'emergency',
      'after_hours',
      'work_summary',
      'created_at',
    ],
    rows: rows.map(({ job: j, customerName, property, technicians }) => [
      jobLabel(j.number),
      j.status,
      j.type,
      j.summary,
      customerName,
      address(property),
      j.scheduledStart,
      j.scheduledEnd,
      j.startedAt,
      j.completedAt,
      j.canceledAt,
      technicians.join('; '),
      j.diagnosticVisit,
      j.emergency,
      j.afterHours,
      j.workSummary,
      j.createdAt,
    ]),
  };
}

export function estimatesCsv(
  rows: {
    estimate: EstimateRow;
    customerName: string;
    jobNumber: number | null;
    optionCount: number;
    approvedOptionName: string | null;
    approvedTotalCents: number | null;
  }[],
  now: Date,
): CsvTable {
  return {
    header: [
      'estimate',
      'status',
      'title',
      'customer',
      'job',
      'options',
      'created_at',
      'sent_at',
      'valid_until',
      'viewed_at',
      'signed_at',
      'signed_by',
      'signed_via',
      'approved_option',
      'approved_total',
      'declined_at',
      'decline_reason',
      'sealed_sha256',
    ],
    rows: rows.map((r) => {
      const e = r.estimate;
      return [
        estimateNumberLabel(e.number),
        effectiveStatus(e, now),
        e.title,
        r.customerName,
        jobLabel(r.jobNumber),
        r.optionCount,
        e.createdAt,
        e.sentAt,
        e.validUntil,
        e.viewedAt,
        e.signedAt,
        e.signedByName,
        e.signedVia,
        r.approvedOptionName,
        centsToDollars(r.approvedTotalCents),
        e.declinedAt,
        e.declineReason,
        e.snapshotSha256,
      ];
    }),
  };
}

function rulesText(value: unknown): string {
  if (!Array.isArray(value)) return '';
  return value
    .map((r) => {
      const code = (r as { code?: string }).code as AppliedRuleCode | undefined;
      return code && APPLIED_RULE_LABELS[code] ? APPLIED_RULE_LABELS[code].en : (code ?? '');
    })
    .filter(Boolean)
    .join('; ');
}

export function invoicesCsv(
  rows: {
    invoice: InvoiceRow;
    customerName: string;
    jobNumber: number | null;
    estimateNumber: number | null;
  }[],
  options: { includeCosts: boolean; now: Date; timeZone?: string },
): CsvTable {
  const header = [
    'invoice',
    'status',
    'customer',
    'job',
    'estimate',
    'issued_at',
    'due_at',
    'paid_at',
    'items',
    'fees',
    'discounts',
    'taxable_base',
    'tax_rate_percent',
    'tax',
    'total',
    'paid',
    'balance',
    'overdue',
    'pricing_rules',
    ...(options.includeCosts ? ['cost', 'margin'] : []),
    'voided_at',
    'void_reason',
    'created_at',
  ];
  return {
    header,
    rows: rows.map(({ invoice: i, customerName, jobNumber, estimateNumber }) => {
      const preTax = Math.max(0, i.itemsCents + i.feesCents - i.discountCents);
      return [
        invoiceNumberLabel(i.number),
        i.status,
        customerName,
        jobLabel(jobNumber),
        estimateNumber ? estimateNumberLabel(estimateNumber) : null,
        i.issuedAt,
        i.dueAt,
        i.paidAt,
        centsToDollars(i.itemsCents),
        centsToDollars(i.feesCents),
        centsToDollars(i.discountCents),
        centsToDollars(i.taxableBaseCents),
        i.taxRateBps / 100,
        centsToDollars(i.taxCents),
        centsToDollars(i.totalCents),
        centsToDollars(i.amountPaidCents),
        centsToDollars(balanceOf(i)),
        isOverdue(i, options.now, options.timeZone),
        rulesText(i.appliedRules),
        ...(options.includeCosts
          ? [
              centsToDollars(i.costCents),
              i.costCents === null ? null : centsToDollars(preTax - i.costCents),
            ]
          : []),
        i.voidedAt,
        i.voidReason,
        i.createdAt,
      ];
    }),
  };
}

export function invoiceLinesCsv(
  rows: { line: InvoiceLineRow; invoice: InvoiceRow; customerName: string }[],
  options: { includeCosts: boolean },
): CsvTable {
  return {
    header: [
      'invoice',
      'invoice_status',
      'issued_at',
      'customer',
      'line',
      'kind',
      'description',
      'quantity',
      'unit_price',
      'amount',
      'taxable',
      'automatic',
      ...(options.includeCosts ? ['unit_cost'] : []),
    ],
    rows: rows.map(({ line: l, invoice: i, customerName }) => [
      invoiceNumberLabel(i.number),
      i.status,
      i.issuedAt,
      customerName,
      l.sortOrder + 1,
      l.kind,
      l.description,
      l.quantity,
      centsToDollars(l.unitPriceCents),
      centsToDollars(l.amountCents),
      l.taxable,
      l.automatic,
      ...(options.includeCosts ? [centsToDollars(l.unitCostCents)] : []),
    ]),
  };
}

export function paymentsCsv(
  rows: { payment: PaymentRow; customerName: string; invoiceNumber: number | null }[],
): CsvTable {
  return {
    header: [
      'payment_id',
      'received_at',
      'customer',
      'invoice',
      'membership_payment',
      'method',
      'status',
      'amount',
      'refunded',
      'net',
      'reference',
      'stripe_payment_intent',
      'failure_message',
      'created_at',
    ],
    rows: rows.map(({ payment: p, customerName, invoiceNumber }) => [
      p.id,
      p.receivedAt,
      customerName,
      invoiceNumber ? invoiceNumberLabel(invoiceNumber) : null,
      p.membershipId !== null,
      p.method,
      p.status,
      centsToDollars(p.amountCents),
      centsToDollars(p.refundedCents),
      centsToDollars(
        p.status === 'succeeded' || p.status === 'refunded' ? p.amountCents - p.refundedCents : 0,
      ),
      p.reference,
      p.stripePaymentIntentId,
      p.failureMessage,
      p.createdAt,
    ]),
  };
}

/** Rounds a summary so the response is plain data. */
export function toReportSummaryDto(summary: ReportSummaryDto): ReportSummaryDto {
  return {
    range: { ...summary.range },
    invoiced: { ...summary.invoiced },
    collected: {
      ...summary.collected,
      byMethod: summary.collected.byMethod.map((m) => ({ ...m })),
    },
    outstanding: {
      ...summary.outstanding,
      aging: summary.outstanding.aging.map((a) => ({ ...a })),
    },
    jobs: {
      completed: summary.jobs.completed,
      byType: summary.jobs.byType.map((t) => ({ ...t })),
      byTechnician: summary.jobs.byTechnician.map((t) => ({
        staffUserId: t.staffUserId,
        name: t.name,
        count: t.count,
      })),
    },
    estimates: { ...summary.estimates },
    memberships: {
      ...summary.memberships,
      byPlan: summary.memberships.byPlan.map((p) => ({ ...p })),
    },
  };
}
