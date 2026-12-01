/**
 * Payments building blocks shared by the routes, the webhook and the autopay
 * worker: Stripe customers, invoice balances, keeping `payments` rows in step
 * with Stripe PaymentIntents, and settling autopay attempts.
 */
import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import {
  AUTOPAY_RETRY_DELAYS_DAYS,
  BILLING_CLIENT_PATHS,
  can,
  PAYMENT_CHANNELS,
  type PaymentChannel,
  type PaymentMethodKind,
  type PaymentStatus,
  type StaffRole,
} from '@ias/shared';
import type { Database, DbOrTx } from '../../db/client';
import { autopayAttempts, customers, invoices, jobAssignments, payments } from '../../db/schema';
import { auditSystem } from '../../lib/audit';
import { conflict, notFound } from '../../lib/errors';
import { isStripeError, type Stripe } from '../../lib/stripe';
import { recalculateInvoicePaymentStatus } from '../invoices/service';
import { notify } from '../notifications/service';
import { clientLink, dateText, messageContext, methodLabel, money } from './messages';

export type PaymentRow = typeof payments.$inferSelect;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Charges tried before autopay gives up: the first one plus the retries. */
export const AUTOPAY_MAX_ATTEMPTS = 1 + AUTOPAY_RETRY_DELAYS_DAYS.length;

// ---------------------------------------------------------------------------
// Stripe customers
// ---------------------------------------------------------------------------

/**
 * The customer's Stripe customer id, creating it on first use. The idempotency
 * key is derived from our id, so two simultaneous requests get the same
 * Stripe customer.
 */
export async function ensureStripeCustomer(
  db: DbOrTx,
  stripe: Stripe,
  customerId: string,
): Promise<string> {
  const [customer] = await db
    .select({
      id: customers.id,
      displayName: customers.displayName,
      email: customers.email,
      phone: customers.phone,
      language: customers.language,
      stripeCustomerId: customers.stripeCustomerId,
    })
    .from(customers)
    .where(eq(customers.id, customerId));
  if (!customer) throw notFound('Customer');
  if (customer.stripeCustomerId) return customer.stripeCustomerId;

  const created = await stripe.customers.create(
    {
      name: customer.displayName,
      ...(customer.email ? { email: customer.email } : {}),
      ...(customer.phone ? { phone: customer.phone } : {}),
      preferred_locales: [customer.language],
      metadata: { customerId: customer.id },
    },
    { idempotencyKey: `ias-customer-${customer.id}` },
  );
  const [saved] = await db
    .update(customers)
    .set({ stripeCustomerId: created.id })
    .where(and(eq(customers.id, customer.id), isNull(customers.stripeCustomerId)))
    .returning({ stripeCustomerId: customers.stripeCustomerId });
  if (saved?.stripeCustomerId) return saved.stripeCustomerId;
  const [again] = await db
    .select({ id: customers.stripeCustomerId })
    .from(customers)
    .where(eq(customers.id, customer.id));
  return again?.id ?? created.id;
}

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

export interface InvoiceForPayment {
  id: string;
  number: number;
  customerId: string;
  jobId: string | null;
  status: (typeof invoices.$inferSelect)['status'];
  totalCents: number;
}

const invoiceColumns = {
  id: invoices.id,
  number: invoices.number,
  customerId: invoices.customerId,
  jobId: invoices.jobId,
  status: invoices.status,
  totalCents: invoices.totalCents,
};

/** An issued invoice of this customer (drafts and other customers' invoices are "not found"). */
export async function loadInvoiceForPortal(
  db: DbOrTx,
  invoiceId: string,
  customerId: string,
): Promise<InvoiceForPayment> {
  const [invoice] = await db
    .select(invoiceColumns)
    .from(invoices)
    .where(and(eq(invoices.id, invoiceId), eq(invoices.customerId, customerId)));
  if (!invoice || invoice.status === 'draft') throw notFound('Invoice');
  return invoice;
}

/** Technicians only reach invoices of jobs assigned to them (404 otherwise). */
export async function loadInvoiceForStaff(
  db: DbOrTx,
  invoiceId: string,
  staff: { id: string; role: StaffRole },
): Promise<InvoiceForPayment> {
  const [invoice] = await db
    .select(invoiceColumns)
    .from(invoices)
    .where(eq(invoices.id, invoiceId));
  if (!invoice) throw notFound('Invoice');
  if (!can(staff.role, 'jobs.read_all')) {
    if (!invoice.jobId) throw notFound('Invoice');
    const [assigned] = await db
      .select({ jobId: jobAssignments.jobId })
      .from(jobAssignments)
      .where(
        and(eq(jobAssignments.jobId, invoice.jobId), eq(jobAssignments.staffUserId, staff.id)),
      );
    if (!assigned) throw notFound('Invoice');
  }
  return invoice;
}

export function assertPayable(invoice: { status: InvoiceForPayment['status'] }): void {
  if (invoice.status === 'open' || invoice.status === 'partially_paid') return;
  if (invoice.status === 'paid') throw conflict('This invoice is already paid');
  if (invoice.status === 'void') throw conflict('This invoice was voided');
  throw conflict('This invoice has not been issued yet');
}

export interface InvoiceBalance {
  totalCents: number;
  /** Succeeded payments minus refunds. */
  paidCents: number;
  /** Bank payments still clearing. */
  processingCents: number;
  /** What can still be charged now. */
  payableCents: number;
}

/** Balance computed from the payments table (the source of truth for money received). */
export async function invoiceBalance(
  db: DbOrTx,
  invoiceId: string,
  totalCents: number,
): Promise<InvoiceBalance> {
  const rows = await db
    .select({
      status: payments.status,
      amountCents: payments.amountCents,
      refundedCents: payments.refundedCents,
    })
    .from(payments)
    .where(eq(payments.invoiceId, invoiceId));
  let paidCents = 0;
  let processingCents = 0;
  for (const row of rows) {
    if (row.status === 'succeeded' || row.status === 'refunded')
      paidCents += row.amountCents - row.refundedCents;
    else if (row.status === 'processing') processingCents += row.amountCents;
  }
  return {
    totalCents,
    paidCents,
    processingCents,
    payableCents: Math.max(0, totalCents - paidCents - processingCents),
  };
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

async function invoiceNumberOf(db: DbOrTx, invoiceId: string | null): Promise<string> {
  if (!invoiceId) return '';
  const [row] = await db
    .select({ number: invoices.number })
    .from(invoices)
    .where(eq(invoices.id, invoiceId));
  return row ? `INV-${row.number}` : '';
}

async function paymentVars(
  db: DbOrTx,
  payment: PaymentRow,
): Promise<Record<string, string | number>> {
  const ctx = await messageContext(db, payment.customerId);
  return {
    customerName: ctx.customerName,
    amount: money(ctx, payment.amountCents),
    invoiceNumber: await invoiceNumberOf(db, payment.invoiceId),
    paymentMethod: methodLabel(ctx, payment.method, payment.methodBrand, payment.methodLast4),
    paidDate: dateText(ctx, payment.receivedAt ?? payment.updatedAt),
    reason: payment.failureMessage ?? '',
    link: clientLink(
      payment.invoiceId
        ? BILLING_CLIENT_PATHS.invoice(payment.invoiceId)
        : BILLING_CLIENT_PATHS.payments,
    ),
  };
}

/** Receipt for a payment that just succeeded ("Receipts are sent automatically"). */
export async function sendReceipt(db: DbOrTx, payment: PaymentRow): Promise<void> {
  await notify(db, {
    key: 'payment_receipt',
    customerId: payment.customerId,
    vars: await paymentVars(db, payment),
    dedupeKey: `payment_receipt:${payment.id}`,
    related: { type: 'payment', id: payment.id },
  });
}

/** Tells the customer a payment failed, with a link to update the payment method. */
export async function sendPaymentFailed(
  db: DbOrTx,
  payment: PaymentRow,
  dedupeKey: string,
): Promise<void> {
  const vars = await paymentVars(db, payment);
  await notify(db, {
    key: 'payment_failed',
    customerId: payment.customerId,
    vars: { ...vars, link: clientLink(BILLING_CLIENT_PATHS.paymentMethods) },
    dedupeKey,
    related: { type: 'payment', id: payment.id },
  });
}

// ---------------------------------------------------------------------------
// PaymentIntent -> payments row
// ---------------------------------------------------------------------------

/** PaymentIntent states a customer or technician can still complete. */
export const OPEN_INTENT_STATUSES: ReadonlySet<Stripe.PaymentIntent.Status> = new Set([
  'requires_payment_method',
  'requires_confirmation',
  'requires_action',
]);

export function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id;
}

function statusFromIntent(pi: Stripe.PaymentIntent): PaymentStatus {
  switch (pi.status) {
    case 'succeeded':
      return 'succeeded';
    case 'processing':
      return 'processing';
    case 'canceled':
      return 'canceled';
    case 'requires_payment_method':
      return pi.last_payment_error ? 'failed' : 'pending';
    default:
      return 'pending';
  }
}

/** Whether a stored status may move to `next` (Stripe is the source of truth, but nothing undoes money received). */
function canTransition(current: PaymentStatus, next: PaymentStatus): boolean {
  if (current === next) return false;
  switch (current) {
    case 'succeeded':
    case 'refunded':
      return false;
    case 'canceled':
      return next === 'processing' || next === 'succeeded';
    case 'failed':
      return next !== 'canceled';
    default:
      return true;
  }
}

function safeFailureMessage(pi: Stripe.PaymentIntent): string | null {
  const message = pi.last_payment_error?.message;
  if (!message)
    return pi.status === 'requires_payment_method' ? 'The payment did not go through' : null;
  return message.slice(0, 300);
}

export function methodKind(type: string | null | undefined): PaymentMethodKind | null {
  return type === 'card' || type === 'us_bank_account' ? type : null;
}

function channelOf(value: string | undefined): PaymentChannel {
  return (PAYMENT_CHANNELS as readonly string[]).includes(value ?? '')
    ? (value as PaymentChannel)
    : 'portal';
}

export interface IntentSyncResult {
  payment: PaymentRow;
  changed: boolean;
  previousStatus: PaymentStatus | null;
}

/** What we know about the card/bank used (from the PaymentMethod). */
export interface MethodDetails {
  type: PaymentMethodKind;
  brand: string | null;
  last4: string | null;
}

export function methodDetailsOf(pm: Stripe.PaymentMethod | null | undefined): MethodDetails | null {
  const type = methodKind(pm?.type);
  if (!pm || !type) return null;
  return {
    type,
    brand: pm.card?.brand ?? pm.us_bank_account?.bank_name ?? null,
    last4: pm.card?.last4 ?? pm.us_bank_account?.last4 ?? null,
  };
}

/** Card/bank details of the method that paid (or tried to pay) the intent. One Stripe call at most. */
export async function intentMethodDetails(
  stripe: Stripe,
  pi: Stripe.PaymentIntent,
): Promise<MethodDetails | null> {
  if (!pi.payment_method) return null;
  if (typeof pi.payment_method === 'object') return methodDetailsOf(pi.payment_method);
  if (pi.status !== 'succeeded' && pi.status !== 'processing') return null;
  return methodDetailsOf(await stripe.paymentMethods.retrieve(pi.payment_method));
}

/**
 * Brings the `payments` row of a PaymentIntent in line with Stripe, then
 * recalculates the invoice, sends the receipt / failure message and settles
 * an autopay attempt. Idempotent: replaying the same state changes nothing.
 * PaymentIntents we didn't create (e.g. Deep Freeze subscription charges,
 * handled through invoice.* events) are ignored.
 */
export async function syncPaymentFromIntent(
  tx: DbOrTx,
  pi: Stripe.PaymentIntent,
  options: { method?: MethodDetails | null } = {},
): Promise<IntentSyncResult | null> {
  const next = statusFromIntent(pi);
  let [row] = await tx.select().from(payments).where(eq(payments.stripePaymentIntentId, pi.id));
  let previousStatus: PaymentStatus | null = row?.status ?? null;

  if (!row) {
    // Created by us but the row is missing (e.g. a crash between Stripe and the database): rebuild it from metadata.
    const invoiceId = pi.metadata?.invoiceId;
    const customerId = pi.metadata?.customerId;
    if (!invoiceId || !customerId) return null;
    const [invoice] = await tx
      .select({ id: invoices.id, customerId: invoices.customerId })
      .from(invoices)
      .where(eq(invoices.id, invoiceId));
    if (!invoice || invoice.customerId !== customerId) return null;
    const [inserted] = await tx
      .insert(payments)
      .values({
        invoiceId,
        customerId,
        method: options.method?.type ?? 'card',
        channel: channelOf(pi.metadata?.channel),
        status: 'pending',
        amountCents: pi.amount,
        stripePaymentIntentId: pi.id,
      })
      .onConflictDoNothing({ target: payments.stripePaymentIntentId })
      .returning();
    row =
      inserted ??
      (await tx.select().from(payments).where(eq(payments.stripePaymentIntentId, pi.id)))[0];
    if (!row) return null;
    previousStatus = null;
  }
  // Membership charges are owned by the invoice.* subscription events.
  if (row.stripeInvoiceId) return { payment: row, changed: false, previousStatus };

  const current = row.status;
  if (!canTransition(current, next)) return { payment: row, changed: false, previousStatus };

  const now = new Date();
  const patch: Partial<typeof payments.$inferInsert> = { status: next };
  if (options.method) {
    patch.method = options.method.type;
    patch.methodBrand = options.method.brand;
    patch.methodLast4 = options.method.last4;
  }
  if (next === 'succeeded') {
    patch.amountCents = pi.amount_received > 0 ? pi.amount_received : pi.amount;
    patch.receivedAt = now;
    patch.failureMessage = null;
    const charge = idOf(pi.latest_charge);
    if (charge) patch.stripeChargeId = charge;
  } else if (next === 'processing') {
    patch.failureMessage = null;
  } else if (next === 'failed') {
    patch.failureMessage = safeFailureMessage(pi);
  } else if (next === 'pending') {
    patch.amountCents = pi.amount;
  }
  const [updated] = await tx.update(payments).set(patch).where(eq(payments.id, row.id)).returning();
  const payment = updated ?? row;

  if (payment.invoiceId) await recalculateInvoicePaymentStatus(tx, payment.invoiceId);
  await auditSystem(tx, 'stripe', {
    action: `payment.${next}`,
    entityType: 'payment',
    entityId: payment.id,
    metadata: {
      invoiceId: payment.invoiceId,
      amountCents: payment.amountCents,
      paymentIntentId: pi.id,
      from: current,
    },
  });

  const attemptId = pi.metadata?.autopayAttemptId;
  if (next === 'succeeded') await sendReceipt(tx, payment);
  if (attemptId) {
    const attemptNumber = Number(pi.metadata?.autopayAttemptNumber ?? '0');
    const outcome =
      next === 'succeeded'
        ? 'succeeded'
        : next === 'processing'
          ? 'processing'
          : next === 'pending'
            ? null
            : 'failed';
    if (outcome) {
      await settleAutopayAttempt(tx, attemptId, attemptNumber, outcome, {
        paymentId: payment.id,
        message: payment.failureMessage,
      });
    }
  } else if (next === 'failed' && current === 'processing') {
    // A bank payment bounced days later: the customer must hear about it.
    await sendPaymentFailed(tx, payment, `payment_failed:${payment.id}`);
  }
  return { payment, changed: true, previousStatus: current };
}

// ---------------------------------------------------------------------------
// Open intents
// ---------------------------------------------------------------------------

export interface OpenIntent {
  row: PaymentRow;
  pi: Stripe.PaymentIntent;
}

/**
 * Refreshes every portal/team PaymentIntent of the invoice that we still
 * think is open: settled ones are synced (late webhook), and the ones that
 * can still be paid are returned.
 */
export async function refreshOpenIntents(
  db: Database,
  stripe: Stripe,
  invoiceId: string,
): Promise<OpenIntent[]> {
  const rows = await db
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.invoiceId, invoiceId),
        isNotNull(payments.stripePaymentIntentId),
        inArray(payments.status, ['pending', 'failed']),
        inArray(payments.channel, ['portal', 'team']),
      ),
    )
    .orderBy(asc(payments.createdAt));
  const open: OpenIntent[] = [];
  for (const row of rows) {
    const pi = await stripe.paymentIntents.retrieve(row.stripePaymentIntentId!);
    if (OPEN_INTENT_STATUSES.has(pi.status)) {
      open.push({ row, pi });
      continue;
    }
    const method = await intentMethodDetails(stripe, pi);
    await db.transaction((tx) => syncPaymentFromIntent(tx, pi, { method }));
  }
  return open;
}

/** Cancels an open PaymentIntent so it can't be paid anymore (another one replaces it). */
export async function cancelIntent(db: Database, stripe: Stripe, open: OpenIntent): Promise<void> {
  try {
    const canceled = await stripe.paymentIntents.cancel(open.pi.id);
    await db.transaction((tx) => syncPaymentFromIntent(tx, canceled));
  } catch (error) {
    if (!isStripeError(error)) throw error;
    // Usually: it was paid a moment ago. Take Stripe's word for it.
    const latest = await stripe.paymentIntents.retrieve(open.pi.id);
    const method = await intentMethodDetails(stripe, latest);
    await db.transaction((tx) => syncPaymentFromIntent(tx, latest, { method }));
  }
}

/** After a cash/check payment: cancel card/bank intents created for the old balance. Never throws. */
export async function cancelOpenIntentsQuietly(
  db: Database,
  stripe: Stripe,
  invoiceId: string,
  log: FastifyBaseLogger,
): Promise<void> {
  try {
    for (const open of await refreshOpenIntents(db, stripe, invoiceId))
      await cancelIntent(db, stripe, open);
  } catch (err) {
    log.warn({ err, invoiceId }, 'could not cancel open payment intents');
  }
}

// ---------------------------------------------------------------------------
// Autopay attempts
// ---------------------------------------------------------------------------

/**
 * Records the outcome of an autopay charge. Only the charge in flight can
 * settle the attempt (`attemptNumber` must match), so a late webhook for an
 * older try can't touch a newer one. Failures are retried after
 * AUTOPAY_RETRY_DELAYS_DAYS; the last failure tells the customer.
 */
export async function settleAutopayAttempt(
  tx: DbOrTx,
  attemptId: string,
  attemptNumber: number,
  outcome: 'succeeded' | 'processing' | 'failed',
  info: { paymentId?: string | null; message?: string | null; now?: Date } = {},
): Promise<void> {
  const [attempt] = await tx
    .select()
    .from(autopayAttempts)
    .where(eq(autopayAttempts.id, attemptId))
    .for('update');
  if (!attempt || attempt.attempts !== attemptNumber) return;
  if (attempt.status !== 'processing' && attempt.status !== 'awaiting_payment') return;
  const now = info.now ?? new Date();
  const paymentId = info.paymentId ?? attempt.lastPaymentId;

  if (outcome === 'succeeded') {
    await tx
      .update(autopayAttempts)
      .set({
        status: 'succeeded',
        finishedAt: now,
        lockedAt: null,
        inFlightKey: null,
        lastError: null,
        lastPaymentId: paymentId,
      })
      .where(eq(autopayAttempts.id, attemptId));
    return;
  }
  if (outcome === 'processing') {
    await tx
      .update(autopayAttempts)
      .set({ status: 'awaiting_payment', lockedAt: null, lastPaymentId: paymentId })
      .where(eq(autopayAttempts.id, attemptId));
    return;
  }

  const lastError = (info.message ?? 'The automatic payment did not go through').slice(0, 300);
  if (attempt.attempts < AUTOPAY_MAX_ATTEMPTS) {
    const delayDays =
      AUTOPAY_RETRY_DELAYS_DAYS[attempt.attempts - 1] ?? AUTOPAY_RETRY_DELAYS_DAYS[0];
    await tx
      .update(autopayAttempts)
      .set({
        status: 'queued',
        nextAttemptAt: new Date(now.getTime() + delayDays * DAY_MS),
        lockedAt: null,
        inFlightKey: null,
        lastError,
        lastPaymentId: paymentId,
      })
      .where(eq(autopayAttempts.id, attemptId));
    await auditSystem(tx, 'system', {
      action: 'autopay.retry_scheduled',
      entityType: 'invoice',
      entityId: attempt.invoiceId,
      metadata: { attemptId, attempts: attempt.attempts, delayDays },
    });
    return;
  }

  await tx
    .update(autopayAttempts)
    .set({
      status: 'failed',
      finishedAt: now,
      lockedAt: null,
      inFlightKey: null,
      lastError,
      lastPaymentId: paymentId,
    })
    .where(eq(autopayAttempts.id, attemptId));
  await auditSystem(tx, 'system', {
    action: 'autopay.failed',
    entityType: 'invoice',
    entityId: attempt.invoiceId,
    metadata: { attemptId, attempts: attempt.attempts },
  });
  const [payment] = paymentId
    ? await tx.select().from(payments).where(eq(payments.id, paymentId))
    : [];
  if (payment) {
    await sendPaymentFailed(
      tx,
      { ...payment, failureMessage: lastError },
      `autopay_failed:${attemptId}`,
    );
  } else {
    const [invoice] = await tx
      .select({ number: invoices.number, totalCents: invoices.totalCents })
      .from(invoices)
      .where(eq(invoices.id, attempt.invoiceId));
    const ctx = await messageContext(tx, attempt.customerId);
    await notify(tx, {
      key: 'payment_failed',
      customerId: attempt.customerId,
      vars: {
        customerName: ctx.customerName,
        amount: money(ctx, invoice?.totalCents ?? 0),
        invoiceNumber: invoice ? `INV-${invoice.number}` : '',
        reason: lastError,
        link: clientLink(BILLING_CLIENT_PATHS.paymentMethods),
      },
      dedupeKey: `autopay_failed:${attemptId}`,
      related: { type: 'invoice', id: attempt.invoiceId },
    });
  }
}
