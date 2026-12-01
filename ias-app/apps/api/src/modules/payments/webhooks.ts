/**
 * Stripe webhook processing.
 *
 * - The signature is verified on the raw body before anything else.
 * - Idempotent: each event id is stored in `stripe_events`; an event already
 *   processed is acknowledged without doing anything. The event row is locked
 *   while it is processed, so two deliveries of the same event can't both run.
 * - Data the payload doesn't carry (card brand/last4, the PaymentIntent of a
 *   subscription invoice) is fetched from Stripe *before* the transaction.
 * - On error the transaction rolls back, the error is stored on the event row
 *   and the route answers 500 so Stripe retries.
 */
import { eq } from 'drizzle-orm';
import type { AppDeps } from '../../context';
import type { DbOrTx } from '../../db/client';
import { stripeEvents } from '../../db/schema';
import type { Stripe } from '../../lib/stripe';
import {
  onSubscriptionDeleted,
  onSubscriptionInvoiceFailed,
  onSubscriptionInvoicePaid,
  onSubscriptionUpdated,
  subscriptionIdOfInvoice,
} from '../memberships/billing';
import { idOf, intentMethodDetails, syncPaymentFromIntent, type MethodDetails } from './core';
import { applyChargeRefund } from './intents';
import { markMethodDetached, saveMethodFromSetupIntent } from './methods';

/** Event types this endpoint handles (configure the same list in the Stripe dashboard). */
export const HANDLED_STRIPE_EVENTS = [
  'payment_intent.succeeded',
  'payment_intent.processing',
  'payment_intent.payment_failed',
  'payment_intent.canceled',
  'charge.refunded',
  'setup_intent.succeeded',
  'payment_method.detached',
  'invoice.paid',
  'invoice.payment_failed',
  'customer.subscription.updated',
  'customer.subscription.deleted',
] as const;

interface Prefetched {
  method: MethodDetails | null;
  paymentMethod: Stripe.PaymentMethod | null;
  invoicePaymentIntentId: string | null;
}

async function prefetch(stripe: Stripe, event: Stripe.Event): Promise<Prefetched> {
  const out: Prefetched = { method: null, paymentMethod: null, invoicePaymentIntentId: null };
  switch (event.type) {
    case 'payment_intent.succeeded':
    case 'payment_intent.processing':
      out.method = await intentMethodDetails(stripe, event.data.object);
      break;
    case 'setup_intent.succeeded': {
      const pm = event.data.object.payment_method;
      if (pm)
        out.paymentMethod = typeof pm === 'string' ? await stripe.paymentMethods.retrieve(pm) : pm;
      break;
    }
    case 'invoice.paid': {
      const invoice = event.data.object;
      if (!subscriptionIdOfInvoice(invoice) || invoice.amount_paid <= 0) break;
      const payments =
        invoice.payments?.data ??
        (invoice.id
          ? (await stripe.invoices.retrieve(invoice.id, { expand: ['payments'] })).payments?.data
          : undefined) ??
        [];
      const paid = payments.find((p) => p.status === 'paid') ?? payments[0];
      out.invoicePaymentIntentId = idOf(paid?.payment.payment_intent ?? null);
      break;
    }
    default:
      break;
  }
  return out;
}

async function dispatch(tx: DbOrTx, event: Stripe.Event, extra: Prefetched): Promise<void> {
  const eventAt = new Date(event.created * 1000);
  switch (event.type) {
    case 'payment_intent.succeeded':
    case 'payment_intent.processing':
    case 'payment_intent.payment_failed':
    case 'payment_intent.canceled':
      await syncPaymentFromIntent(tx, event.data.object, { method: extra.method });
      return;
    case 'charge.refunded':
      await applyChargeRefund(tx, event.data.object);
      return;
    case 'setup_intent.succeeded':
      await saveMethodFromSetupIntent(tx, event.data.object, extra.paymentMethod);
      return;
    case 'payment_method.detached':
      await markMethodDetached(tx, event.data.object.id);
      return;
    case 'invoice.paid':
      await onSubscriptionInvoicePaid(tx, event.data.object, {
        eventAt,
        paymentIntentId: extra.invoicePaymentIntentId,
      });
      return;
    case 'invoice.payment_failed':
      await onSubscriptionInvoiceFailed(tx, event.data.object, { eventAt });
      return;
    case 'customer.subscription.updated':
      await onSubscriptionUpdated(tx, event.data.object, { eventAt });
      return;
    case 'customer.subscription.deleted':
      await onSubscriptionDeleted(tx, event.data.object, { eventAt });
      return;
    default:
      return;
  }
}

export type WebhookOutcome = 'processed' | 'duplicate' | 'ignored';

/** Processes one verified Stripe event exactly once. Throws (-> 500, Stripe retries) on failure. */
export async function processStripeEvent(
  deps: AppDeps,
  stripe: Stripe,
  event: Stripe.Event,
): Promise<WebhookOutcome> {
  const { db } = deps;
  const [seen] = await db
    .select({ processedAt: stripeEvents.processedAt })
    .from(stripeEvents)
    .where(eq(stripeEvents.id, event.id));
  if (seen?.processedAt) return 'duplicate';
  if (!seen)
    await db.insert(stripeEvents).values({ id: event.id, type: event.type }).onConflictDoNothing();
  const handled = (HANDLED_STRIPE_EVENTS as readonly string[]).includes(event.type);

  try {
    const extra = handled
      ? await prefetch(stripe, event)
      : { method: null, paymentMethod: null, invoicePaymentIntentId: null };
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(stripeEvents)
        .where(eq(stripeEvents.id, event.id))
        .for('update');
      if (row?.processedAt) return 'duplicate' as const;
      if (handled) await dispatch(tx, event, extra);
      await tx
        .update(stripeEvents)
        .set({ processedAt: new Date(), error: null })
        .where(eq(stripeEvents.id, event.id));
      return handled ? ('processed' as const) : ('ignored' as const);
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db
      .update(stripeEvents)
      .set({ error: message.slice(0, 2000) })
      .where(eq(stripeEvents.id, event.id))
      .catch(() => undefined);
    deps.log.error({ err: error, eventId: event.id, type: event.type }, 'stripe webhook failed');
    throw error;
  }
}
