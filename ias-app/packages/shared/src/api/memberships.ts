/**
 * API contract: memberships (Deep Freeze for homes, Glacier for businesses).
 *
 * Rules (from the website Terms §6 and the client specification):
 * - Deep Freeze: monthly charge to the card/bank on file until canceled. The
 *   first charge runs on the fourth business day after sign-up (three-business-day
 *   cancellation period); canceling before that costs nothing and ends it at once.
 *   The membership starts (benefits apply) with the first paid charge.
 * - Two tune-ups every 12 months, the first after the third monthly payment.
 * - Cancel anytime, one tap: it ends at the end of the paid period and benefits
 *   continue until then. No refunds.
 * - Failed payment: benefits keep applying for `membershipGraceDays` (2) days,
 *   then pause until the account is paid.
 * - Glacier: written commercial agreement (price, interval, visits). Created by
 *   the office and billed with regular invoices; canceled through the office.
 *
 * Endpoints (all under /api/v1)
 * Portal
 * - GET  /portal/memberships                      -> { items: MembershipDto[] }
 * - GET  /portal/memberships/:id                  -> MembershipDto
 * - POST /portal/memberships/deep-freeze          body PortalDeepFreezeSignupInput -> MembershipDto
 * - POST /portal/memberships/:id/cancel           body PortalCancelMembershipInput -> MembershipDto
 * - PUT  /portal/memberships/:id/payment-method   body MembershipPaymentMethodInput -> MembershipDto
 * Team (memberships.manage to change, customers.read to view)
 * - GET  /team/memberships                        query MembershipListQuery -> Page<TeamMembershipDto>
 * - GET  /team/memberships/maintenance-due        query { days } -> { items: MaintenanceDueDto[] }
 * - GET  /team/memberships/:id                    -> TeamMembershipDto
 * - POST /team/memberships/deep-freeze            body TeamDeepFreezeSignupInput -> TeamMembershipDto
 * - POST /team/memberships/glacier                body GlacierCreateInput -> TeamMembershipDto
 * - PATCH /team/memberships/:id                   body GlacierUpdateInput (Glacier only) -> TeamMembershipDto
 * - POST /team/memberships/:id/cancel             body TeamCancelMembershipInput -> TeamMembershipDto
 */
import { z } from 'zod';
import type { MembershipPlan, MembershipStatus } from '../enums';
import { MEMBERSHIP_PLANS, MEMBERSHIP_STATUSES } from '../enums';
import { centsSchema, dateSchema, idSchema, pageQuerySchema } from './common';

/** Bump when the Deep Freeze membership agreement changes. */
export const DEEP_FREEZE_TERMS_VERSION = '2026-11-30';

/** Business days after sign-up during which the customer can cancel at no cost (first charge runs the day after). */
export const DEEP_FREEZE_CANCELLATION_BUSINESS_DAYS = 3;

/** The first Deep Freeze tune-up is due after this many monthly payments. */
export const DEEP_FREEZE_FIRST_VISIT_AFTER_PAYMENTS = 3;

export const GLACIER_BILLING_INTERVALS = ['month', 'quarter', 'year'] as const;
export type GlacierBillingInterval = (typeof GLACIER_BILLING_INTERVALS)[number];

/** Visits per year that divide the year evenly (every 12, 6, 4, 3, 2 or 1 months). */
export const VISITS_PER_YEAR_OPTIONS = [1, 2, 3, 4, 6, 12] as const;

/** Reasons offered on the cancellation form (same as the website). */
export const MEMBERSHIP_CANCEL_REASONS = [
  'moving',
  'price',
  'not_using_benefits',
  'new_system_or_warranty',
  'not_happy',
  'switching_company',
  'other',
] as const;
export type MembershipCancelReason = (typeof MEMBERSHIP_CANCEL_REASONS)[number];

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export const portalDeepFreezeSignupSchema = z
  .object({
    propertyId: idSchema,
    /** One of the customer's saved methods (GET /portal/payment-methods). */
    paymentMethodId: idSchema,
    /** The Deep Freeze membership agreement (DEEP_FREEZE_TERMS_VERSION). */
    acceptTerms: z.literal(true, { error: 'Please accept the membership agreement' }),
  })
  .strict();
export type PortalDeepFreezeSignupInput = z.infer<typeof portalDeepFreezeSignupSchema>;

export const teamDeepFreezeSignupSchema = z
  .object({
    customerId: idSchema,
    propertyId: idSchema,
    paymentMethodId: idSchema,
    /** Staff confirms the customer signed the membership agreement. */
    customerAgreed: z.literal(true, { error: 'The customer must accept the membership agreement' }),
  })
  .strict();
export type TeamDeepFreezeSignupInput = z.infer<typeof teamDeepFreezeSignupSchema>;

const visitsPerYearSchema = z
  .number()
  .int()
  .refine(
    (v) => (VISITS_PER_YEAR_OPTIONS as readonly number[]).includes(v),
    'Choose 1, 2, 3, 4, 6 or 12 visits a year',
  );

export const glacierCreateSchema = z
  .object({
    customerId: idSchema,
    propertyId: idSchema.nullable().optional(),
    /** Agreement price per billing interval. */
    priceCents: centsSchema,
    billingInterval: z.enum(GLACIER_BILLING_INTERVALS),
    /** Defaults to the Glacier setting (4: quarterly). */
    visitsPerYear: visitsPerYearSchema.optional(),
    agreementNotes: z.string().trim().max(5000).optional(),
    /** Agreement start (defaults to today). */
    startDate: dateSchema.optional(),
    /** Defaults to one interval after the start. */
    firstVisitDue: dateSchema.optional(),
  })
  .strict();
export type GlacierCreateInput = z.infer<typeof glacierCreateSchema>;

export const glacierUpdateSchema = z
  .object({
    propertyId: idSchema.nullable().optional(),
    priceCents: centsSchema.optional(),
    billingInterval: z.enum(GLACIER_BILLING_INTERVALS).optional(),
    visitsPerYear: visitsPerYearSchema.optional(),
    agreementNotes: z.string().trim().max(5000).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export type GlacierUpdateInput = z.infer<typeof glacierUpdateSchema>;

export const portalCancelMembershipSchema = z
  .object({
    reason: z.enum(MEMBERSHIP_CANCEL_REASONS).optional(),
    comment: z.string().trim().max(1000).optional(),
  })
  .strict();
export type PortalCancelMembershipInput = z.infer<typeof portalCancelMembershipSchema>;

export const teamCancelMembershipSchema = z
  .object({
    /** period_end: benefits until the paid period ends (default). immediate: ends now, no refund. */
    mode: z.enum(['period_end', 'immediate']).default('period_end'),
    reason: z.string().trim().max(1000).optional(),
  })
  .strict();
export type TeamCancelMembershipInput = z.infer<typeof teamCancelMembershipSchema>;

export const membershipPaymentMethodSchema = z.object({ paymentMethodId: idSchema }).strict();
export type MembershipPaymentMethodInput = z.infer<typeof membershipPaymentMethodSchema>;

export const membershipListQuerySchema = pageQuerySchema.extend({
  status: z.enum(MEMBERSHIP_STATUSES).optional(),
  plan: z.enum(MEMBERSHIP_PLANS).optional(),
  customerId: idSchema.optional(),
});
export type MembershipListQuery = z.infer<typeof membershipListQuerySchema>;

export const maintenanceDueQuerySchema = z.object({
  days: z.coerce.number().int().min(0).max(365).default(30),
});
export type MaintenanceDueQuery = z.infer<typeof maintenanceDueQuerySchema>;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export interface MembershipVisitDto {
  id: string;
  /** YYYY-MM-DD */
  dueDate: string;
  completedAt: string | null;
  jobId: string | null;
}

export interface MembershipPropertyDto {
  id: string;
  label: string | null;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  zip: string;
}

export interface MembershipDto {
  id: string;
  plan: MembershipPlan;
  status: MembershipStatus;
  /** Benefits (discount, no diagnostic fee...) apply right now, including the 2-day grace after a failed payment. */
  benefitsActive: boolean;
  property: MembershipPropertyDto | null;
  priceCents: number;
  billingInterval: string;
  visitsPerYear: number;
  /** Date of the first paid charge: the membership start. */
  startedAt: string | null;
  /** Deep Freeze: when the first monthly charge runs. */
  firstChargeAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  canceledAt: string | null;
  pastDueSince: string | null;
  nextMaintenanceDue: string | null;
  lastMaintenanceAt: string | null;
  paymentMethod: { id: string; type: string; brand: string | null; last4: string | null } | null;
  visits: MembershipVisitDto[];
  createdAt: string;
}

export interface TeamMembershipDto extends MembershipDto {
  customerId: string;
  customerName: string;
  agreementNotes: string | null;
  cancelReason: string | null;
  cancelRequestedAt: string | null;
  termsVersion: string | null;
  termsAcceptedAt: string | null;
  stripeSubscriptionId: string | null;
  createdById: string | null;
}

export interface MaintenanceDueDto {
  visitId: string;
  dueDate: string;
  overdue: boolean;
  membershipId: string;
  plan: MembershipPlan;
  customerId: string;
  customerName: string;
  property: MembershipPropertyDto | null;
}
