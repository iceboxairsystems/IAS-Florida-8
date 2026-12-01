/**
 * Autopay: when an invoice is issued for a customer with autopay on, a row is
 * queued; the worker charges the saved card/bank off-session for the balance
 * at that moment ("unless you pay another way first"), retrying after 1, 3
 * and 5 days, and tells the customer when the last try fails.
 */
import { and, asc, eq, inArray, isNull, lt, lte, or } from 'drizzle-orm';
import type { AppDeps } from '../../context';
import type { Database, DbOrTx } from '../../db/client';
import { autopayAttempts, invoices, savedPaymentMethods } from '../../db/schema';
import { auditSystem } from '../../lib/audit';
import {
  getStripe,
  isStripeConfigured,
  isStripeError,
  isStripeTransientError,
  type Stripe,
} from '../../lib/stripe';
import {
  cancelIntent,
  ensureStripeCustomer,
  invoiceBalance,
  refreshOpenIntents,
  settleAutopayAttempt,
  syncPaymentFromIntent,
  type MethodDetails,
} from './core';
import { autopayMethodFor } from './methods';

type AttemptRow = typeof autopayAttempts.$inferSelect;

/**
 * Wait after the invoice is issued before charging, so a customer paying the
 * technician on site isn't charged twice. Terms: "once the work is done,
 * unless you pay another way first".
 */
export const AUTOPAY_FIRST_ATTEMPT_DELAY_MS = 60 * 60 * 1000;
/** A worker that died mid-charge releases its rows after this long. */
const STALE_LOCK_MS = 15 * 60 * 1000;
/** Bank payment still clearing, or Stripe unreachable: look again later. */
const RECHECK_MS = 60 * 60 * 1000;
const BATCH_SIZE = 25;

/**
 * Queues the autopay charge for a newly issued invoice. Runs inside the
 * caller's transaction and makes no Stripe calls. Never throws for business
 * reasons: no autopay, nothing to pay or an already queued invoice just return.
 */
export async function queueAutopayForInvoice(db: DbOrTx, invoiceId: string): Promise<void> {
  const [invoice] = await db
    .select({
      id: invoices.id,
      customerId: invoices.customerId,
      status: invoices.status,
      totalCents: invoices.totalCents,
    })
    .from(invoices)
    .where(eq(invoices.id, invoiceId));
  if (
    !invoice ||
    (invoice.status !== 'open' && invoice.status !== 'partially_paid') ||
    invoice.totalCents <= 0
  )
    return;
  const [method] = await db
    .select({ id: savedPaymentMethods.id })
    .from(savedPaymentMethods)
    .where(
      and(
        eq(savedPaymentMethods.customerId, invoice.customerId),
        eq(savedPaymentMethods.autopayEnabled, true),
        isNull(savedPaymentMethods.detachedAt),
      ),
    )
    .limit(1);
  if (!method) return;
  await db
    .insert(autopayAttempts)
    .values({
      invoiceId: invoice.id,
      customerId: invoice.customerId,
      savedPaymentMethodId: method.id,
      nextAttemptAt: new Date(Date.now() + AUTOPAY_FIRST_ATTEMPT_DELAY_MS),
    })
    .onConflictDoNothing({ target: autopayAttempts.invoiceId });
}

/** Claims due attempts (and stale ones) so parallel workers never charge the same invoice. */
async function claimDueAttempts(db: Database, now: Date): Promise<AttemptRow[]> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(autopayAttempts)
      .where(
        or(
          and(eq(autopayAttempts.status, 'queued'), lte(autopayAttempts.nextAttemptAt, now)),
          and(
            eq(autopayAttempts.status, 'processing'),
            lt(autopayAttempts.lockedAt, new Date(now.getTime() - STALE_LOCK_MS)),
          ),
        ),
      )
      .orderBy(asc(autopayAttempts.nextAttemptAt))
      .limit(BATCH_SIZE)
      .for('update', { skipLocked: true });
    if (rows.length === 0) return [];
    await tx
      .update(autopayAttempts)
      .set({ status: 'processing', lockedAt: now })
      .where(
        inArray(
          autopayAttempts.id,
          rows.map((r) => r.id),
        ),
      );
    return rows;
  });
}

async function finish(
  db: Database,
  attempt: AttemptRow,
  status: 'skipped',
  reason: string,
): Promise<void> {
  await db
    .update(autopayAttempts)
    .set({ status, finishedAt: new Date(), lockedAt: null, inFlightKey: null, lastError: reason })
    .where(eq(autopayAttempts.id, attempt.id));
  await auditSystem(db, 'system', {
    action: 'autopay.skipped',
    entityType: 'invoice',
    entityId: attempt.invoiceId,
    metadata: { attemptId: attempt.id, reason },
  });
}

async function recheckLater(db: Database, attempt: AttemptRow, reason: string): Promise<void> {
  await db
    .update(autopayAttempts)
    .set({
      status: 'queued',
      nextAttemptAt: new Date(Date.now() + RECHECK_MS),
      lockedAt: null,
      lastError: reason,
    })
    .where(eq(autopayAttempts.id, attempt.id));
}

/** One charge. Returns true when Stripe was asked to charge. */
async function chargeAttempt(deps: AppDeps, stripe: Stripe, attempt: AttemptRow): Promise<boolean> {
  const { db } = deps;
  const [invoice] = await db
    .select({
      id: invoices.id,
      number: invoices.number,
      customerId: invoices.customerId,
      status: invoices.status,
      totalCents: invoices.totalCents,
    })
    .from(invoices)
    .where(eq(invoices.id, attempt.invoiceId));
  if (!invoice || (invoice.status !== 'open' && invoice.status !== 'partially_paid')) {
    await finish(db, attempt, 'skipped', 'The invoice is no longer open');
    return false;
  }
  const method = await autopayMethodFor(db, invoice.customerId, attempt.savedPaymentMethodId);
  if (!method) {
    await finish(db, attempt, 'skipped', 'Autopay was turned off');
    return false;
  }

  const stripeCustomerId = await ensureStripeCustomer(db, stripe, invoice.customerId);
  // A payment screen left open in the app must not be paid on top of this charge.
  for (const open of await refreshOpenIntents(db, stripe, invoice.id))
    await cancelIntent(db, stripe, open);
  const balance = await invoiceBalance(db, invoice.id, invoice.totalCents);
  if (balance.payableCents <= 0) {
    if (balance.processingCents > 0)
      await recheckLater(db, attempt, 'A bank payment is still clearing');
    else await finish(db, attempt, 'skipped', 'Already paid');
    return false;
  }

  // Reuse the key of a charge that was in flight when a worker died, so Stripe never charges twice.
  const attemptNumber = attempt.inFlightKey ? attempt.attempts : attempt.attempts + 1;
  const key = attempt.inFlightKey ?? `ias-autopay-${attempt.id}-${attemptNumber}`;
  await db
    .update(autopayAttempts)
    .set({ inFlightKey: key, attempts: attemptNumber, savedPaymentMethodId: method.id })
    .where(eq(autopayAttempts.id, attempt.id));

  const details: MethodDetails = {
    type: method.type,
    brand: method.type === 'card' ? method.brand : method.bankName,
    last4: method.last4,
  };
  let pi: Stripe.PaymentIntent;
  try {
    pi = await stripe.paymentIntents.create(
      {
        amount: balance.payableCents,
        currency: 'usd',
        customer: stripeCustomerId,
        payment_method: method.stripePaymentMethodId,
        payment_method_types: [method.type],
        off_session: true,
        confirm: true,
        description: `Invoice INV-${invoice.number} (autopay)`,
        metadata: {
          invoiceId: invoice.id,
          customerId: invoice.customerId,
          channel: 'autopay',
          invoiceNumber: String(invoice.number),
          autopayAttemptId: attempt.id,
          autopayAttemptNumber: String(attemptNumber),
        },
      },
      { idempotencyKey: key },
    );
  } catch (error) {
    if (isStripeTransientError(error) || !isStripeError(error)) {
      deps.log.warn({ err: error, attemptId: attempt.id }, 'autopay charge postponed');
      await recheckLater(db, attempt, 'Payment provider unavailable');
      return true;
    }
    const failedIntent = error.payment_intent;
    await db.transaction(async (tx) => {
      if (failedIntent) await syncPaymentFromIntent(tx, failedIntent, { method: details });
      await settleAutopayAttempt(tx, attempt.id, attemptNumber, 'failed', {
        message: error.message || 'The automatic payment did not go through',
      });
    });
    return true;
  }

  await db.transaction(async (tx) => {
    const synced = await syncPaymentFromIntent(tx, pi, { method: details });
    const outcome =
      pi.status === 'succeeded'
        ? 'succeeded'
        : pi.status === 'processing'
          ? 'processing'
          : 'failed';
    await settleAutopayAttempt(tx, attempt.id, attemptNumber, outcome, {
      paymentId: synced?.payment.id ?? null,
      message: outcome === 'failed' ? 'The payment needs the customer to confirm it' : null,
    });
  });
  return true;
}

/** Worker task: charges due autopay attempts. Returns how many attempts were handled. */
export async function runAutopayQueue(deps: AppDeps): Promise<number> {
  if (!isStripeConfigured(deps.config)) return 0;
  const stripe = getStripe(deps.config);
  const claimed = await claimDueAttempts(deps.db, new Date());
  for (const attempt of claimed) {
    try {
      await chargeAttempt(deps, stripe, attempt);
    } catch (err) {
      deps.log.error({ err, attemptId: attempt.id }, 'autopay attempt failed unexpectedly');
      await recheckLater(deps.db, attempt, 'Unexpected error, will retry').catch(() => undefined);
    }
  }
  return claimed.length;
}
