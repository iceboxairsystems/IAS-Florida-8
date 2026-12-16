/**
 * API contract: invoices. An invoice is built automatically from what the
 * customer signed plus the automatic fees and discounts of the pricing engine.
 * Lines are frozen once the invoice leaves draft.
 */
import { z } from 'zod';
import { INVOICE_STATUSES, type InvoiceStatus, type Language, type LineKind } from '../enums';
import type { AppliedRule, AppliedRuleCode } from '../pricing';
import { dateSchema, idSchema, pageQuerySchema } from './common';

/** INV-1001 */
export function invoiceNumberLabel(n: number): string {
  return `INV-${n}`;
}

export const invoiceOverridesSchema = z.object({
  waiveDiagnosticFee: z.boolean().default(false),
  waiveAfterHoursFee: z.boolean().default(false),
});
export type InvoiceOverrides = z.infer<typeof invoiceOverridesSchema>;

const reason = z.string().trim().min(3, 'Explain the reason').max(500);

/** Office: build the invoice of a completed job now (same rules as the automatic one). */
export const invoiceFromJobSchema = z
  .object({
    overrides: invoiceOverridesSchema.optional(),
    reason: reason.optional(),
    /** false keeps it as a draft to review before issuing. Default true. */
    issue: z.boolean().default(true),
  })
  .refine(
    (v) => !(v.overrides?.waiveDiagnosticFee || v.overrides?.waiveAfterHoursFee) || v.reason,
    {
      message: 'Explain why the fee is waived',
      path: ['reason'],
    },
  );
export type InvoiceFromJobInput = z.input<typeof invoiceFromJobSchema>;

/** Draft only: price again with office overrides (audited). */
export const repriceInvoiceSchema = z.object({
  overrides: invoiceOverridesSchema,
  reason,
});
export type RepriceInvoiceInput = z.input<typeof repriceInvoiceSchema>;

export const voidInvoiceSchema = z.object({ reason });
export type VoidInvoiceInput = z.infer<typeof voidInvoiceSchema>;

export const invoiceListQuerySchema = pageQuerySchema.extend({
  status: z.enum(INVOICE_STATUSES).optional(),
  /** Open or partially paid. */
  unpaid: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  customerId: idSchema.optional(),
  jobId: idSchema.optional(),
  /** Issued on or after this local date (YYYY-MM-DD, business time zone). */
  from: dateSchema.optional(),
  /** Issued on or before this local date. */
  to: dateSchema.optional(),
});
export type InvoiceListQuery = z.input<typeof invoiceListQuerySchema>;

export const invoicePdfQuerySchema = z.object({ lang: z.enum(['en', 'es']).optional() });

export interface InvoiceLineDto {
  id: string;
  kind: LineKind;
  description: string;
  quantity: number;
  unitPriceCents: number;
  /** Negative for discounts. */
  amountCents: number;
  taxable: boolean;
  /** Added by the pricing engine (diagnostic, after-hours, member discount). */
  automatic: boolean;
  sortOrder: number;
  /** Owner only. */
  unitCostCents?: number | null;
}

export interface InvoiceDto {
  id: string;
  number: number;
  /** "INV-1001" */
  numberLabel: string;
  status: InvoiceStatus;
  customer: { id: string; displayName: string; companyName: string | null; language: Language };
  property: {
    id: string;
    line1: string;
    line2: string | null;
    city: string;
    state: string;
    zip: string;
  } | null;
  jobId: string | null;
  jobNumber: number | null;
  estimateId: string | null;
  estimateNumber: number | null;
  issuedAt: string | null;
  dueAt: string | null;
  paidAt: string | null;
  /** True from the day after the due date (business time zone) while a balance is open. */
  overdue: boolean;
  /** Calendar days past the due date in the business time zone; 0 when not overdue. The apps show this number. */
  daysOverdue: number;
  itemsCents: number;
  feesCents: number;
  discountCents: number;
  taxableBaseCents: number;
  taxRateBps: number;
  taxCents: number;
  totalCents: number;
  amountPaidCents: number;
  balanceCents: number;
  appliedRules: AppliedRule[];
  lines: InvoiceLineDto[];
  customerNote: string | null;
  lastSentAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  /** Staff only. */
  internalNotes?: string | null;
  /** Staff only: the inputs the pricing engine used. */
  pricingContext?: Record<string, unknown> | null;
  /** Owner only. */
  costCents?: number | null;
  /** Owner only: total before tax minus cost. */
  marginCents?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceSummaryDto {
  id: string;
  number: number;
  numberLabel: string;
  status: InvoiceStatus;
  customerId: string;
  customerName: string;
  jobId: string | null;
  jobNumber: number | null;
  issuedAt: string | null;
  dueAt: string | null;
  paidAt: string | null;
  overdue: boolean;
  /** Same rule as InvoiceDto.daysOverdue. */
  daysOverdue: number;
  totalCents: number;
  amountPaidCents: number;
  balanceCents: number;
  createdAt: string;
}

export interface InvoiceFromJobResult {
  /** Null when nothing is billable (e.g. a member's diagnostic visit with no work). */
  invoice: InvoiceDto | null;
  /** False when the job already had an invoice (it is returned instead). */
  created: boolean;
}

/** How each applied pricing rule is explained to people, in both languages. */
export const APPLIED_RULE_LABELS: Record<AppliedRuleCode, Record<Language, string>> = {
  diagnostic_fee_charged: { en: 'Diagnostic fee', es: 'Cargo de diagnóstico' },
  diagnostic_fee_waived_work_completed: {
    en: 'Diagnostic waived — work approved',
    es: 'Diagnóstico sin cargo — trabajo aprobado',
  },
  diagnostic_fee_waived_member: {
    en: 'Diagnostic waived — Deep Freeze member',
    es: 'Diagnóstico sin cargo — miembro Deep Freeze',
  },
  diagnostic_fee_waived_override: {
    en: 'Diagnostic waived by the office',
    es: 'Diagnóstico sin cargo por decisión de la oficina',
  },
  after_hours_fee_charged: { en: 'After-hours fee', es: 'Cargo fuera de horario' },
  after_hours_fee_waived_member_emergency: {
    en: 'After-hours fee waived — Deep Freeze member emergency',
    es: 'Sin cargo fuera de horario — emergencia de miembro Deep Freeze',
  },
  after_hours_fee_waived_override: {
    en: 'After-hours fee waived by the office',
    es: 'Sin cargo fuera de horario por decisión de la oficina',
  },
  member_discount_applied: {
    en: 'Deep Freeze member discount',
    es: 'Descuento de miembro Deep Freeze',
  },
  commercial_agreement_pricing: {
    en: 'Commercial pricing per written agreement',
    es: 'Precio comercial según el contrato escrito',
  },
};

/** Names of the lines the pricing engine adds, in both languages. */
export const AUTOMATIC_LINE_LABELS: Partial<Record<LineKind, Record<Language, string>>> = {
  diagnostic_fee: { en: 'Diagnostic visit', es: 'Visita de diagnóstico' },
  after_hours_fee: { en: 'After-hours service', es: 'Servicio fuera de horario' },
  member_discount: { en: 'Deep Freeze member discount', es: 'Descuento de miembro Deep Freeze' },
};
