import { index, integer, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { id, timestamps, ts } from './columns';
import { customers } from './customers';
import { invoices, payments, savedPaymentMethods } from './billing';

/**
 * queued -> processing (worker claimed it) -> succeeded | awaiting_payment (bank debit in flight)
 *        -> queued again with a later nextAttemptAt (retry) -> failed (final) | skipped (nothing to charge)
 */
export const autopayAttemptStatusEnum = pgEnum('autopay_attempt_status', [
  'queued',
  'processing',
  'awaiting_payment',
  'succeeded',
  'failed',
  'skipped',
]);

/**
 * Autopay queue: one row per issued invoice of a customer with autopay on.
 * The worker charges the saved card/bank off-session (processAutopayQueue),
 * never inside the request that issued the invoice.
 */
export const autopayAttempts = pgTable(
  'autopay_attempts',
  {
    id: id(),
    invoiceId: uuid()
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    /** Method chosen when queued; the worker falls back to the customer's current autopay method. */
    savedPaymentMethodId: uuid().references(() => savedPaymentMethods.id, { onDelete: 'set null' }),
    status: autopayAttemptStatusEnum().notNull().default('queued'),
    /** Charges tried so far. */
    attempts: integer().notNull().default(0),
    nextAttemptAt: ts().notNull().defaultNow(),
    /** Set while a worker holds the row; stale locks are reclaimed. */
    lockedAt: ts(),
    /** Stripe idempotency key of the charge in flight, reused if the worker crashed mid-call. */
    inFlightKey: text(),
    lastPaymentId: uuid().references(() => payments.id, { onDelete: 'set null' }),
    lastError: text(),
    finishedAt: ts(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('autopay_attempts_invoice_key').on(t.invoiceId),
    index('autopay_attempts_due_idx').on(t.status, t.nextAttemptAt),
  ],
);
