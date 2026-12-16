/**
 * API contract: estimates with several options (good / better / best), the
 * on-screen signature and the sealed copy of what was signed.
 *
 * Costs and margins (`unitCostCents`, `costCents`, `marginCents`) appear only in
 * owner responses. Portal responses never include costs or internal notes.
 */
import { z } from 'zod';
import {
  ESTIMATE_STATUSES,
  type CustomerType,
  type EstimateStatus,
  type Language,
  type LineKind,
} from '../enums';
import { MANUAL_LINE_KINDS, type AppliedRule, type ManualLineKind } from '../pricing';
import { centsSchema, idSchema, pageQuerySchema } from './common';

/** E-1001 */
export function estimateNumberLabel(n: number): string {
  return `E-${n}`;
}

/** Quantity with up to two decimals (1.5 hours), greater than 0. */
export const lineQuantitySchema = z
  .number()
  .positive('Quantity must be greater than 0')
  .max(99_999)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-9, 'Use at most two decimals');

const title = z.string().trim().min(1, 'Enter a title').max(200);
const longText = (max: number) => z.string().trim().max(max).nullable().optional();

export const estimateOptionInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(120),
  description: longText(2000),
  recommended: z.boolean().optional(),
});

export const createEstimateSchema = z
  .object({
    /** When a job is given, customer and property default to the job's. Technicians must give a job assigned to them. */
    jobId: idSchema.nullable().optional(),
    customerId: idSchema.optional(),
    propertyId: idSchema.optional(),
    title,
    message: longText(4000),
    internalNotes: longText(4000),
    /** Default: one option named "Option 1". */
    options: z.array(estimateOptionInputSchema).min(1).max(6).optional(),
  })
  .refine((v) => v.jobId || (v.customerId && v.propertyId), {
    message: 'Choose a job, or a customer and a property',
    path: ['customerId'],
  });
export type CreateEstimateInput = z.input<typeof createEstimateSchema>;

/**
 * Only draft estimates can be edited, except `internalNotes` and `jobId`, which
 * the office can set at any time (e.g. link a signed installation quote to the
 * job that does the work, so the job's invoice bills it). An estimate's job is
 * set once.
 */
export const updateEstimateSchema = z
  .object({
    title,
    message: longText(4000),
    internalNotes: longText(4000),
    propertyId: idSchema,
    jobId: idSchema,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateEstimateInput = z.input<typeof updateEstimateSchema>;

export const estimateListQuerySchema = pageQuerySchema.extend({
  /** One status or several separated by commas: "sent,viewed". */
  status: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v, ctx) => {
      if (!v) return undefined;
      const values = v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const value of values) {
        if (!(ESTIMATE_STATUSES as readonly string[]).includes(value)) {
          ctx.addIssue({ code: 'custom', message: `Unknown status "${value}"` });
          return z.NEVER;
        }
      }
      return values as EstimateStatus[];
    }),
  customerId: idSchema.optional(),
  jobId: idSchema.optional(),
});
export type EstimateListQuery = z.input<typeof estimateListQuerySchema>;

export const createEstimateOptionSchema = estimateOptionInputSchema;
export const updateEstimateOptionSchema = estimateOptionInputSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export const estimateReorderSchema = z.object({ ids: z.array(idSchema).min(1).max(200) });
export type EstimateReorderInput = z.infer<typeof estimateReorderSchema>;

/**
 * A line from the price book (name in the customer's language, price, cost,
 * taxable and discount eligibility are copied) or a custom line.
 */
export const createEstimateLineSchema = z
  .object({
    priceBookItemId: idSchema.optional(),
    kind: z.enum(MANUAL_LINE_KINDS).optional(),
    description: z.string().trim().min(1).max(500).optional(),
    quantity: lineQuantitySchema.default(1),
    unitPriceCents: centsSchema.optional(),
    /** Owner only; ignored for other roles. */
    unitCostCents: centsSchema.nullable().optional(),
    taxable: z.boolean().optional(),
    memberDiscountEligible: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.priceBookItemId) return;
    if (!v.description)
      ctx.addIssue({ code: 'custom', path: ['description'], message: 'Enter a description' });
    if (v.unitPriceCents === undefined)
      ctx.addIssue({ code: 'custom', path: ['unitPriceCents'], message: 'Enter a price' });
    if (!v.kind) ctx.addIssue({ code: 'custom', path: ['kind'], message: 'Choose a kind' });
  });
export type CreateEstimateLineInput = z.input<typeof createEstimateLineSchema>;

export const updateEstimateLineSchema = z
  .object({
    kind: z.enum(MANUAL_LINE_KINDS),
    description: z.string().trim().min(1).max(500),
    quantity: lineQuantitySchema,
    unitPriceCents: centsSchema,
    /** Owner only. */
    unitCostCents: centsSchema.nullable(),
    taxable: z.boolean(),
    memberDiscountEligible: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateEstimateLineInput = z.input<typeof updateEstimateLineSchema>;

/** Max decoded size of a signature image. */
export const SIGNATURE_MAX_BYTES = 500 * 1024;

export const signEstimateSchema = z.object({
  optionId: idSchema,
  signerName: z.string().trim().min(2, 'Enter the name of the person signing').max(120),
  /** PNG data URL from the signature pad: data:image/png;base64,... */
  signaturePng: z
    .string()
    .max(Math.ceil((SIGNATURE_MAX_BYTES * 4) / 3) + 100, 'The signature image is too large')
    .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/, 'The signature must be a PNG image'),
});
export type SignEstimateInput = z.infer<typeof signEstimateSchema>;

export const declineEstimateSchema = z.object({
  reason: z.string().trim().max(1000).nullable().optional(),
});
export const voidEstimateSchema = declineEstimateSchema;

export const estimatePdfQuerySchema = z.object({
  /** Default: the customer's language. */
  lang: z.enum(['en', 'es']).optional(),
});

export type EstimateSignedVia = 'technician_device' | 'client_app';

export interface EstimateLineDto {
  id: string;
  optionId: string;
  priceBookItemId: string | null;
  kind: ManualLineKind;
  description: string;
  quantity: number;
  unitPriceCents: number;
  /** quantity × unit price; negative for discount lines. */
  amountCents: number;
  /** Owner only. */
  unitCostCents?: number | null;
  taxable: boolean;
  memberDiscountEligible: boolean;
  sortOrder: number;
}

/** A line the pricing engine adds (diagnostic, after-hours, member discount). */
export interface EstimateAutomaticLineDto {
  kind: LineKind;
  description: string;
  /** Negative for discounts. */
  amountCents: number;
  taxable: boolean;
}

/**
 * What the customer pays if they approve this option, computed by the same
 * pricing engine the invoice uses (membership, after-hours, diagnostic waiver).
 */
export interface EstimateOptionPricingDto {
  itemsCents: number;
  feesCents: number;
  discountCents: number;
  taxableBaseCents: number;
  taxCents: number;
  totalCents: number;
  automaticLines: EstimateAutomaticLineDto[];
  appliedRules: AppliedRule[];
  /** Owner only. Null when a line has no cost. */
  costCents?: number | null;
  /** Owner only. */
  marginCents?: number | null;
}

export interface EstimateOptionDto {
  id: string;
  name: string;
  description: string | null;
  recommended: boolean;
  sortOrder: number;
  /** True for the option the customer signed. */
  approved: boolean;
  lines: EstimateLineDto[];
  pricing: EstimateOptionPricingDto;
}

export interface EstimatePartyDto {
  id: string;
  type: CustomerType;
  displayName: string;
  companyName: string | null;
  language: Language;
}

export interface EstimatePropertyDto {
  id: string;
  label: string | null;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  zip: string;
}

export interface EstimateSignatureDto {
  signedAt: string;
  signerName: string;
  signedVia: EstimateSignedVia;
  /** sha256 of the sealed copy. */
  snapshotSha256: string;
  /** False if the sealed copy no longer matches its hash (should never happen). */
  sealVerified: boolean;
}

export interface EstimateDto {
  id: string;
  number: number;
  /** "E-1001" */
  numberLabel: string;
  /** "expired" is reported as soon as validUntil passes, even before the nightly task runs. */
  status: EstimateStatus;
  title: string;
  message: string | null;
  /** Staff only. */
  internalNotes?: string | null;
  customer: EstimatePartyDto;
  property: EstimatePropertyDto;
  jobId: string | null;
  jobNumber: number | null;
  sentAt: string | null;
  viewedAt: string | null;
  validUntil: string | null;
  approvedOptionId: string | null;
  declinedAt: string | null;
  declineReason: string | null;
  voidedAt: string | null;
  locked: boolean;
  signature: EstimateSignatureDto | null;
  /** Whether the signed-in person can sign it now (portal: approvers only). */
  canSign: boolean;
  options: EstimateOptionDto[];
  createdAt: string;
  updatedAt: string;
}

/** What an estimate row in a list shows (customer Billing, office Estimates). */
export interface EstimateListAmount {
  cents: number;
  /** Several options at different amounts: the lowest, read "From $X". */
  from: boolean;
  /** No total could be computed: the lines' subtotal, which the row must label as a subtotal. */
  subtotal: boolean;
}

/**
 * The amount a list row shows for an estimate: the same as the estimate itself. Signed: the approved
 * total. Otherwise each option's total (fees, membership discounts and tax included), the lowest
 * with "From" when the options differ. Only when no total is known, the lines' subtotal, labelled.
 */
export function estimateListAmount(
  estimate: Pick<
    EstimateSummaryDto,
    | 'approvedTotalCents'
    | 'optionCount'
    | 'minTotalCents'
    | 'maxTotalCents'
    | 'minSubtotalCents'
    | 'maxSubtotalCents'
  >,
): EstimateListAmount {
  if (estimate.approvedTotalCents !== null)
    return { cents: estimate.approvedTotalCents, from: false, subtotal: false };
  if (estimate.minTotalCents !== null && estimate.maxTotalCents !== null) {
    return {
      cents: estimate.minTotalCents,
      from: estimate.optionCount > 1 && estimate.minTotalCents !== estimate.maxTotalCents,
      subtotal: false,
    };
  }
  return {
    cents: estimate.minSubtotalCents,
    from: estimate.optionCount > 1 && estimate.minSubtotalCents !== estimate.maxSubtotalCents,
    subtotal: true,
  };
}

export interface EstimateSummaryDto {
  id: string;
  number: number;
  numberLabel: string;
  status: EstimateStatus;
  title: string;
  customerId: string;
  customerName: string;
  propertyId: string;
  jobId: string | null;
  jobNumber: number | null;
  optionCount: number;
  /** Lowest and highest option subtotal: the lines only, before fees, membership discounts and tax. */
  minSubtotalCents: number;
  maxSubtotalCents: number;
  /**
   * Lowest and highest option total exactly as the estimate itself shows it (the same pricing as the
   * detail: fees, membership discounts and tax included; a signed estimate: its sealed copy). Lists
   * show these. Null only when an option could not be priced; then show the subtotal, labelled.
   */
  minTotalCents: number | null;
  maxTotalCents: number | null;
  /** Total of the signed option, from the sealed copy. */
  approvedTotalCents: number | null;
  sentAt: string | null;
  validUntil: string | null;
  signedAt: string | null;
  createdAt: string;
}
