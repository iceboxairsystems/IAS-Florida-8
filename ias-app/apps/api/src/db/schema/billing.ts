import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { id, timestamps, ts } from './columns';
import {
  billingIntervalEnum,
  invoiceStatusEnum,
  lineKindEnum,
  membershipPlanEnum,
  membershipStatusEnum,
  paymentChannelEnum,
  paymentMethodEnum,
  paymentStatusEnum,
} from './enums';
import { customers, portalUsers, properties } from './customers';
import { estimateOptions, estimates } from './estimates';
import { jobs } from './jobs';
import { priceBookItems } from './pricebook';
import { staffUsers } from './staff';

/** Invoice. Built from the approved estimate option by the pricing engine. */
export const invoices = pgTable(
  'invoices',
  {
    id: id(),
    number: integer().generatedAlwaysAsIdentity({ startWith: 1001 }).notNull(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    propertyId: uuid().references(() => properties.id, { onDelete: 'set null' }),
    jobId: uuid().references(() => jobs.id, { onDelete: 'set null' }),
    estimateId: uuid().references(() => estimates.id, { onDelete: 'set null' }),
    estimateOptionId: uuid().references(() => estimateOptions.id, { onDelete: 'set null' }),
    /** Membership charge (Glacier agreement invoices); memberships is declared below (lazy reference). */
    membershipId: uuid().references((): AnyPgColumn => memberships.id, { onDelete: 'set null' }),
    status: invoiceStatusEnum().notNull().default('draft'),
    issuedAt: ts(),
    dueAt: ts(),
    paidAt: ts(),
    itemsCents: integer().notNull().default(0),
    feesCents: integer().notNull().default(0),
    discountCents: integer().notNull().default(0),
    taxableBaseCents: integer().notNull().default(0),
    taxRateBps: integer().notNull().default(0),
    taxCents: integer().notNull().default(0),
    totalCents: integer().notNull().default(0),
    amountPaidCents: integer().notNull().default(0),
    /** Owner-only. */
    costCents: integer(),
    /** Pricing rules that were applied (diagnostic waived, member discount...). */
    appliedRules: jsonb().$type<{ code: string; amountCents?: number }[]>().notNull().default([]),
    /** Pricing inputs used (after hours, emergency, overrides), for the audit trail. */
    pricingContext: jsonb(),
    customerNote: text(),
    internalNotes: text(),
    /** Last time the invoice was sent to the customer (invoice_sent). */
    lastSentAt: ts(),
    voidedAt: ts(),
    voidReason: text(),
    createdById: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('invoices_number_key').on(t.number),
    index('invoices_customer_idx').on(t.customerId),
    index('invoices_status_idx').on(t.status),
    index('invoices_job_idx').on(t.jobId),
    index('invoices_property_idx').on(t.propertyId),
    index('invoices_membership_idx').on(t.membershipId),
    // One live invoice per job (a voided one can be replaced). The invoices module also locks the job row.
    uniqueIndex('invoices_job_live_key')
      .on(t.jobId)
      .where(sql`${t.jobId} is not null and ${t.status} <> 'void'`),
    // Basis points: 0% to 100%.
    check('invoices_tax_rate_check', sql`${t.taxRateBps} between 0 and 10000`),
  ],
);

export const invoiceLines = pgTable(
  'invoice_lines',
  {
    id: id(),
    invoiceId: uuid()
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    priceBookItemId: uuid().references(() => priceBookItems.id, { onDelete: 'set null' }),
    kind: lineKindEnum().notNull(),
    description: text().notNull(),
    quantity: numeric({ precision: 10, scale: 2, mode: 'number' }).notNull(),
    unitPriceCents: integer().notNull(),
    unitCostCents: integer(),
    /** Signed; negative for discounts. */
    amountCents: integer().notNull(),
    taxableAmountCents: integer().notNull().default(0),
    taxable: boolean().notNull().default(false),
    memberDiscountEligible: boolean().notNull().default(true),
    /** Added by the pricing engine. */
    automatic: boolean().notNull().default(false),
    sortOrder: integer().notNull().default(0),
    createdAt: ts().notNull().defaultNow(),
  },
  (t) => [index('invoice_lines_invoice_idx').on(t.invoiceId), check('invoice_lines_quantity_check', sql`${t.quantity} > 0`)],
);

/** Card or bank account saved in Stripe for a customer. We store only Stripe's ids and display info. */
export const savedPaymentMethods = pgTable(
  'saved_payment_methods',
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    stripePaymentMethodId: text().notNull(),
    type: paymentMethodEnum().notNull(),
    brand: text(),
    last4: text(),
    expMonth: integer(),
    expYear: integer(),
    bankName: text(),
    isDefault: boolean().notNull().default(false),
    /** Pay invoice balances automatically with this method (card-on-file authorization signed). */
    autopayEnabled: boolean().notNull().default(false),
    autopayAuthorizedAt: ts(),
    autopayAuthorizedByPortalUserId: uuid().references(() => portalUsers.id, { onDelete: 'set null' }),
    /** Version of the authorization text the customer accepted (AUTOPAY_TERMS_VERSION in @ias/shared). */
    autopayTermsVersion: text(),
    detachedAt: ts(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('saved_payment_methods_stripe_key').on(t.stripePaymentMethodId),
    index('saved_payment_methods_customer_idx').on(t.customerId),
    check('saved_payment_methods_exp_month_check', sql`${t.expMonth} is null or ${t.expMonth} between 1 and 12`),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: id(),
    invoiceId: uuid().references(() => invoices.id, { onDelete: 'restrict' }),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    /** Deep Freeze subscription charge; money keeps its membership (restrict). */
    membershipId: uuid().references((): AnyPgColumn => memberships.id, { onDelete: 'restrict' }),
    method: paymentMethodEnum().notNull(),
    /** Where the payment came from: portal | team | autopay | offline | membership (PAYMENT_CHANNELS in @ias/shared). */
    channel: paymentChannelEnum().notNull().default('offline'),
    /** Card brand ("visa") or bank name, and last 4 digits, for receipts. Never the full number. */
    methodBrand: text(),
    methodLast4: text(),
    status: paymentStatusEnum().notNull().default('pending'),
    amountCents: integer().notNull(),
    refundedCents: integer().notNull().default(0),
    stripePaymentIntentId: text(),
    stripeChargeId: text(),
    stripeInvoiceId: text(),
    /** Check number, cash note... */
    reference: text(),
    failureMessage: text(),
    receivedById: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
    paidByPortalUserId: uuid().references(() => portalUsers.id, { onDelete: 'set null' }),
    receivedAt: ts(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('payments_stripe_pi_key').on(t.stripePaymentIntentId),
    uniqueIndex('payments_stripe_invoice_key').on(t.stripeInvoiceId),
    index('payments_invoice_idx').on(t.invoiceId),
    index('payments_customer_idx').on(t.customerId),
    // Webhook fallback when an event names only the charge; membership payment history.
    index('payments_stripe_charge_idx').on(t.stripeChargeId),
    index('payments_membership_idx').on(t.membershipId),
  ],
);

/** Deep Freeze (residential, monthly) and Glacier (commercial, per agreement) memberships. */
export const memberships = pgTable(
  'memberships',
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    propertyId: uuid().references(() => properties.id, { onDelete: 'set null' }),
    plan: membershipPlanEnum().notNull(),
    status: membershipStatusEnum().notNull().default('pending'),
    /** Monthly price for Deep Freeze; agreement price for Glacier. */
    priceCents: integer().notNull(),
    /** "month" for Deep Freeze; Glacier may be "month", "quarter" or "year". */
    billingInterval: billingIntervalEnum().notNull().default('month'),
    visitsPerYear: integer().notNull(),
    stripeSubscriptionId: text(),
    startedAt: ts(),
    currentPeriodEnd: ts(),
    pastDueSince: ts(),
    cancelAtPeriodEnd: boolean().notNull().default(false),
    canceledAt: ts(),
    cancelReason: text(),
    nextMaintenanceDue: date({ mode: 'string' }),
    lastMaintenanceAt: ts(),
    /** Glacier: written agreement terms, units covered, response times. */
    agreementNotes: text(),
    /** Saved card/bank the Deep Freeze subscription charges. */
    savedPaymentMethodId: uuid().references(() => savedPaymentMethods.id, { onDelete: 'set null' }),
    /** Deep Freeze: when the first monthly charge runs (after the three-business-day cancellation period). */
    firstChargeAt: ts(),
    /** Membership agreement accepted at sign-up (version, when, by which portal user; null when signed up by staff). */
    termsVersion: text(),
    termsAcceptedAt: ts(),
    termsAcceptedByPortalUserId: uuid().references(() => portalUsers.id, { onDelete: 'set null' }),
    /** When the customer or office asked to cancel (the end may come later, at period end). */
    cancelRequestedAt: ts(),
    /** `created` time of the newest Stripe event applied to the status, so late events can't undo newer ones. */
    stripeSyncedAt: ts(),
    createdById: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('memberships_stripe_sub_key').on(t.stripeSubscriptionId),
    index('memberships_customer_idx').on(t.customerId),
    index('memberships_status_idx').on(t.status),
    check('memberships_amounts_check', sql`${t.priceCents} >= 0 and ${t.visitsPerYear} > 0`),
  ],
);

/** Each maintenance visit owed under a membership, for reminders and tracking. */
export const membershipVisits = pgTable(
  'membership_visits',
  {
    id: id(),
    membershipId: uuid()
      .notNull()
      .references(() => memberships.id, { onDelete: 'cascade' }),
    dueDate: date({ mode: 'string' }).notNull(),
    jobId: uuid().references(() => jobs.id, { onDelete: 'set null' }),
    completedAt: ts(),
    reminderSentAt: ts(),
    ...timestamps(),
  },
  (t) => [
    index('membership_visits_membership_idx').on(t.membershipId),
    index('membership_visits_due_idx').on(t.dueDate),
    uniqueIndex('membership_visits_due_key').on(t.membershipId, t.dueDate),
  ],
);

