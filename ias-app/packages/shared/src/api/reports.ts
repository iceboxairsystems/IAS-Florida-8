/**
 * API contract: reports and spreadsheet exports (owner only).
 * Dates are local calendar dates in the business time zone (America/New_York).
 */
import { z } from 'zod';
import type { JobType, MembershipPlan, PaymentMethodKind } from '../enums';
import { dateSchema } from './common';

export const reportRangeQuerySchema = z
  .object({
    /** Default: first day of the current month. */
    from: dateSchema.optional(),
    /** Default: today. Inclusive. */
    to: dateSchema.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: 'The start date must be before the end date',
    path: ['from'],
  });
export type ReportRangeQuery = z.input<typeof reportRangeQuerySchema>;

export const REPORT_EXPORT_DATASETS = [
  'customers',
  'jobs',
  'estimates',
  'invoices',
  'invoice-lines',
  'payments',
  'pricebook',
] as const;
export type ReportExportDataset = (typeof REPORT_EXPORT_DATASETS)[number];

export const reportExportQuerySchema = z
  .object({
    /** Optional local date range; without it the whole history is exported. */
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    /** invoices only: open and partially paid. */
    unpaid: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: 'The start date must be before the end date',
    path: ['from'],
  });
export type ReportExportQuery = z.input<typeof reportExportQuerySchema>;

export const INVOICE_AGING_BUCKETS = ['0_30', '31_60', '61_90', '90_plus'] as const;
export type InvoiceAgingBucket = (typeof INVOICE_AGING_BUCKETS)[number];

export interface ReportSummaryDto {
  range: { from: string; to: string; timezone: string };
  /** Invoices issued in the range (not drafts, not void). */
  invoiced: {
    count: number;
    totalCents: number;
    itemsCents: number;
    feesCents: number;
    discountCents: number;
    taxCents: number;
  };
  /** Money received in the range, net of refunds. */
  collected: {
    count: number;
    totalCents: number;
    byMethod: { method: PaymentMethodKind; count: number; amountCents: number }[];
  };
  /** Unpaid balances today, by days past the due date. */
  outstanding: {
    count: number;
    balanceCents: number;
    aging: { bucket: InvoiceAgingBucket; count: number; balanceCents: number }[];
  };
  jobs: {
    completed: number;
    byType: { type: JobType; count: number }[];
    byTechnician: { staffUserId: string; name: string; count: number }[];
  };
  estimates: {
    /** Sent in the range. */
    sent: number;
    /** Of those sent in the range, how many were signed. */
    approved: number;
    declined: number;
    /** approved / sent, in basis points (2500 = 25%). */
    conversionRateBps: number;
    /** Total of the signed options (from the sealed copies), signed in the range. */
    approvedValueCents: number;
  };
  memberships: {
    active: number;
    /** Monthly recurring revenue (Glacier quarterly/yearly prices are spread per month). */
    mrrCents: number;
    byPlan: { plan: MembershipPlan; active: number; mrrCents: number }[];
  };
}
