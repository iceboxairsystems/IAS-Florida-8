import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { id, timestamps, ts } from './columns';
import { estimateStatusEnum, lineKindEnum } from './enums';
import { customers, portalUsers, properties } from './customers';
import { attachments, jobs } from './jobs';
import { priceBookItems } from './pricebook';
import { staffUsers } from './staff';

/**
 * Estimate with one or more options (good / better / best). Once signed it is
 * locked: a database trigger rejects any change to the estimate's options and
 * lines, and `snapshot` + `snapshotSha256` keep a sealed copy of what was signed.
 */
export const estimates = pgTable(
  'estimates',
  {
    id: id(),
    number: integer().generatedAlwaysAsIdentity({ startWith: 1001 }).notNull(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    propertyId: uuid()
      .notNull()
      .references(() => properties.id, { onDelete: 'restrict' }),
    jobId: uuid().references(() => jobs.id, { onDelete: 'set null' }),
    status: estimateStatusEnum().notNull().default('draft'),
    title: text().notNull(),
    /** Message to the customer. */
    message: text(),
    internalNotes: text(),
    sentAt: ts(),
    viewedAt: ts(),
    validUntil: ts(),
    approvedOptionId: uuid(),
    declinedAt: ts(),
    declineReason: text(),
    voidedAt: ts(),
    voidReason: text(),
    // Signature
    signedAt: ts(),
    signedByName: text(),
    signedByPortalUserId: uuid().references(() => portalUsers.id, { onDelete: 'set null' }),
    /** "technician_device" or "client_app". */
    signedVia: text(),
    /** The signature image; a sealed signature can never lose it (restrict). */
    signatureAttachmentId: uuid().references(() => attachments.id, { onDelete: 'restrict' }),
    signerIp: text(),
    signerUserAgent: text(),
    /** Sealed copy of the estimate as signed (options, lines, totals, terms). */
    snapshot: jsonb(),
    /** sha256 of the canonical JSON of `snapshot`. */
    snapshotSha256: text(),
    locked: boolean().notNull().default(false),
    createdById: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('estimates_number_key').on(t.number),
    index('estimates_customer_idx').on(t.customerId),
    index('estimates_status_idx').on(t.status),
    index('estimates_job_idx').on(t.jobId),
    index('estimates_signature_attachment_idx').on(t.signatureAttachmentId),
  ],
);

export const estimateOptions = pgTable(
  'estimate_options',
  {
    id: id(),
    estimateId: uuid()
      .notNull()
      .references(() => estimates.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    description: text(),
    recommended: boolean().notNull().default(false),
    sortOrder: integer().notNull().default(0),
    ...timestamps(),
  },
  (t) => [index('estimate_options_estimate_idx').on(t.estimateId)],
);

export const estimateLines = pgTable(
  'estimate_lines',
  {
    id: id(),
    optionId: uuid()
      .notNull()
      .references(() => estimateOptions.id, { onDelete: 'cascade' }),
    priceBookItemId: uuid().references(() => priceBookItems.id, { onDelete: 'set null' }),
    kind: lineKindEnum().notNull(),
    description: text().notNull(),
    quantity: numeric({ precision: 10, scale: 2, mode: 'number' }).notNull(),
    unitPriceCents: integer().notNull(),
    /** Owner-only. */
    unitCostCents: integer(),
    taxable: boolean().notNull().default(false),
    memberDiscountEligible: boolean().notNull().default(true),
    sortOrder: integer().notNull().default(0),
    ...timestamps(),
  },
  (t) => [index('estimate_lines_option_idx').on(t.optionId), check('estimate_lines_quantity_check', sql`${t.quantity} > 0`)],
);
