/**
 * Membership sign-up, changes and cancellation, plus the Stripe subscription
 * events that move a Deep Freeze membership through its life:
 *
 *   sign-up -> pending (Stripe trial until the first charge, on the 4th business day)
 *   invoice.paid (first charge) -> active, startedAt, visits scheduled, welcome message
 *   invoice.payment_failed -> past_due (benefits keep applying for the grace days)
 *   invoice.paid -> active again
 *   cancel -> cancel_at_period_end (benefits until then) -> customer.subscription.deleted -> canceled
 *
 * Glacier (commercial) memberships have no Stripe subscription: the office
 * creates them from the written agreement and bills them with regular
 * invoices (invoices.membershipId), which autopay can pay like any invoice.
 */
import { and, eq, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import {
  BILLING_CLIENT_PATHS,
  DEEP_FREEZE_TERMS_VERSION,
  MEMBERSHIP_CANCEL_REASONS,
  type GlacierCreateInput,
  type GlacierUpdateInput,
  type MembershipCancelReason,
} from '@ias/shared';
import type { AppDeps } from '../../context';
import type { Database, DbOrTx } from '../../db/client';
import {
  customers,
  memberships,
  membershipVisits,
  payments,
  properties,
  savedPaymentMethods,
} from '../../db/schema';
import { audit, auditSystem } from '../../lib/audit';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { getSettings } from '../../lib/settings';
import {
  getStripe,
  isStripeError,
  isStripeMissing,
  toFriendlyStripeError,
  type Stripe,
} from '../../lib/stripe';
import { notify } from '../notifications/service';
import { ensureStripeCustomer, idOf, sendPaymentFailed, sendReceipt } from '../payments/core';
import { clientLink, dateText, messageContext, money, planName } from '../payments/messages';
import type { MembershipRow } from './dto';
import { addMonths, deepFreezeFirstChargeAt, localDate, localDateTimeToUtc } from './schedule';
import { dropOpenVisits, ensureVisitSchedule } from './service';

/** Stripe Product used when STRIPE_PRICE_DEEP_FREEZE isn't set (created on first sign-up). */
export const DEEP_FREEZE_PRODUCT_ID = 'ias_deep_freeze';

/** Statuses of a membership that is still running (one Deep Freeze per home). */
const RUNNING_STATUSES = ['pending', 'active', 'past_due', 'paused'] as const;

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

async function sendMembershipStarted(db: DbOrTx, m: MembershipRow): Promise<void> {
  const ctx = await messageContext(db, m.customerId);
  await notify(db, {
    key: 'membership_started',
    customerId: m.customerId,
    vars: {
      customerName: ctx.customerName,
      planName: planName(m.plan),
      amount: money(ctx, m.priceCents),
      link: clientLink(BILLING_CLIENT_PATHS.membership(m.id)),
    },
    dedupeKey: `membership_started:${m.id}`,
    related: { type: 'membership', id: m.id },
  });
}

/** Written confirmation of every cancellation (Terms §6). Sent once per membership. */
async function sendMembershipCanceled(db: DbOrTx, m: MembershipRow, endsAt: Date): Promise<void> {
  const ctx = await messageContext(db, m.customerId);
  await notify(db, {
    key: 'membership_canceled',
    customerId: m.customerId,
    vars: {
      customerName: ctx.customerName,
      planName: planName(m.plan),
      endDate: dateText(ctx, endsAt),
      link: clientLink(BILLING_CLIENT_PATHS.membership(m.id)),
    },
    dedupeKey: `membership_canceled:${m.id}`,
    related: { type: 'membership', id: m.id },
  });
}

// ---------------------------------------------------------------------------
// Deep Freeze sign-up
// ---------------------------------------------------------------------------

/** The Stripe product for Deep Freeze, created once with a fixed id (safe to call repeatedly). */
export async function ensureDeepFreezeProduct(stripe: Stripe): Promise<string> {
  try {
    const product = await stripe.products.retrieve(DEEP_FREEZE_PRODUCT_ID);
    return product.id;
  } catch (error) {
    if (!isStripeMissing(error)) throw error;
  }
  try {
    const product = await stripe.products.create(
      {
        id: DEEP_FREEZE_PRODUCT_ID,
        name: 'Deep Freeze membership',
        description: 'Home AC membership: 2 tune-ups a year, 10% off repairs, no diagnostic fee.',
        metadata: { plan: 'deep_freeze' },
      },
      { idempotencyKey: 'ias-product-deep-freeze' },
    );
    return product.id;
  } catch (error) {
    // Created by a parallel sign-up a moment ago.
    if (isStripeError(error) && error.code === 'resource_already_exists')
      return DEEP_FREEZE_PRODUCT_ID;
    throw error;
  }
}

function periodEndOf(sub: Stripe.Subscription): Date | null {
  const end = sub.items?.data?.[0]?.current_period_end;
  return end ? new Date(end * 1000) : null;
}

export interface DeepFreezeSignupInput {
  customerId: string;
  propertyId: string;
  paymentMethodId: string;
  /** Set when the customer signed up in the app (agreement accepted by that person). */
  portalUserId: string | null;
  /** Set when staff signed the customer up. */
  staffId: string | null;
}

/**
 * Starts a Deep Freeze membership: a Stripe subscription charging the saved
 * card/bank monthly, first charge on the fourth business day (the customer
 * can cancel for free until then). The membership is `pending` until that
 * first charge is paid.
 */
export async function signUpDeepFreeze(
  deps: AppDeps,
  request: FastifyRequest,
  input: DeepFreezeSignupInput,
): Promise<MembershipRow> {
  const { db, config } = deps;
  const stripe = getStripe(config);
  const settings = await getSettings(db);

  const [customer] = await db.select().from(customers).where(eq(customers.id, input.customerId));
  if (!customer || customer.status !== 'active') throw notFound('Customer');
  if (customer.type !== 'residential') {
    throw badRequest(
      'Deep Freeze is our plan for homes. Please contact our office about Glacier for businesses.',
    );
  }
  const [property] = await db
    .select()
    .from(properties)
    .where(and(eq(properties.id, input.propertyId), eq(properties.customerId, customer.id)));
  if (!property || property.archivedAt) throw notFound('Property');
  const [method] = await db
    .select()
    .from(savedPaymentMethods)
    .where(
      and(
        eq(savedPaymentMethods.id, input.paymentMethodId),
        eq(savedPaymentMethods.customerId, customer.id),
      ),
    );
  if (!method || method.detachedAt) throw notFound('Payment method');

  const now = new Date();
  const firstChargeAt = deepFreezeFirstChargeAt(now, settings);
  const pending = await db.transaction(async (tx) => {
    // One running Deep Freeze per home, even with two taps at once.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`deep_freeze:${property.id}`}))`);
    const [existing] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(
          eq(memberships.propertyId, property.id),
          eq(memberships.plan, 'deep_freeze'),
          inArray(memberships.status, [...RUNNING_STATUSES]),
        ),
      );
    if (existing) throw conflict('This home already has a Deep Freeze membership');
    const [row] = await tx
      .insert(memberships)
      .values({
        customerId: customer.id,
        propertyId: property.id,
        plan: 'deep_freeze',
        status: 'pending',
        priceCents: settings.deepFreezeMonthlyCents,
        billingInterval: 'month',
        visitsPerYear: settings.deepFreezeVisitsPerYear,
        savedPaymentMethodId: method.id,
        firstChargeAt,
        currentPeriodEnd: firstChargeAt,
        termsVersion: DEEP_FREEZE_TERMS_VERSION,
        termsAcceptedAt: now,
        termsAcceptedByPortalUserId: input.portalUserId,
        createdById: input.staffId,
      })
      .returning();
    return row!;
  });

  let subscription: Stripe.Subscription;
  try {
    const stripeCustomerId = await ensureStripeCustomer(db, stripe, customer.id);
    const item: Stripe.SubscriptionCreateParams.Item = config.STRIPE_PRICE_DEEP_FREEZE
      ? { price: config.STRIPE_PRICE_DEEP_FREEZE }
      : {
          price_data: {
            currency: 'usd',
            product: await ensureDeepFreezeProduct(stripe),
            unit_amount: settings.deepFreezeMonthlyCents,
            recurring: { interval: 'month' },
          },
        };
    subscription = await stripe.subscriptions.create(
      {
        customer: stripeCustomerId,
        items: [item],
        default_payment_method: method.stripePaymentMethodId,
        trial_end: Math.floor(firstChargeAt.getTime() / 1000),
        proration_behavior: 'none',
        payment_settings: { payment_method_types: ['card', 'us_bank_account'] },
        description: 'Deep Freeze membership',
        metadata: {
          membershipId: pending.id,
          customerId: customer.id,
          propertyId: property.id,
          plan: 'deep_freeze',
        },
      },
      { idempotencyKey: `ias-membership-${pending.id}` },
    );
  } catch (error) {
    // Nothing was created in Stripe: forget the pending row so the customer can try again.
    await db.delete(memberships).where(eq(memberships.id, pending.id));
    throw toFriendlyStripeError(error, 'We could not start your membership. Please try again.');
  }

  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(memberships)
      .set({
        stripeSubscriptionId: subscription.id,
        currentPeriodEnd: periodEndOf(subscription) ?? firstChargeAt,
        stripeSyncedAt: new Date(subscription.created * 1000),
      })
      .where(eq(memberships.id, pending.id))
      .returning();
    await audit(tx, request, {
      action: 'membership.signed_up',
      entityType: 'membership',
      entityId: pending.id,
      metadata: {
        plan: 'deep_freeze',
        customerId: customer.id,
        propertyId: property.id,
        firstChargeAt: firstChargeAt.toISOString(),
        termsVersion: DEEP_FREEZE_TERMS_VERSION,
        stripeSubscriptionId: subscription.id,
      },
    });
    return row!;
  });
}

// ---------------------------------------------------------------------------
// Glacier
// ---------------------------------------------------------------------------

/** Commercial agreement entered by the office. Active from the start date, billed with invoices. */
export async function createGlacier(
  db: Database,
  request: FastifyRequest,
  input: GlacierCreateInput,
  staffId: string,
): Promise<MembershipRow> {
  const settings = await getSettings(db);
  const [customer] = await db.select().from(customers).where(eq(customers.id, input.customerId));
  if (!customer || customer.status !== 'active') throw notFound('Customer');
  if (customer.type !== 'commercial')
    throw badRequest('Glacier is the commercial plan. Use Deep Freeze for homes.');
  if (input.propertyId) {
    const [property] = await db
      .select({ id: properties.id })
      .from(properties)
      .where(and(eq(properties.id, input.propertyId), eq(properties.customerId, customer.id)));
    if (!property) throw notFound('Property');
  }
  const now = new Date();
  const startedAt = input.startDate
    ? localDateTimeToUtc(input.startDate, 0, settings.timezone)
    : now;
  if (input.firstVisitDue && input.startDate && input.firstVisitDue < input.startDate) {
    throw badRequest('The first visit cannot be before the start date', {
      firstVisitDue: ['Must be on or after the start date'],
    });
  }

  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(memberships)
      .values({
        customerId: customer.id,
        propertyId: input.propertyId ?? null,
        plan: 'glacier',
        status: 'active',
        priceCents: input.priceCents,
        billingInterval: input.billingInterval,
        visitsPerYear: input.visitsPerYear ?? settings.glacierVisitsPerYear,
        agreementNotes: input.agreementNotes || null,
        startedAt,
        createdById: staffId,
      })
      .returning();
    if (input.firstVisitDue) {
      await tx
        .insert(membershipVisits)
        .values({ membershipId: row!.id, dueDate: input.firstVisitDue });
    }
    await ensureVisitSchedule(tx, row!.id, now);
    const [fresh] = await tx.select().from(memberships).where(eq(memberships.id, row!.id));
    await sendMembershipStarted(tx, fresh!);
    await audit(tx, request, {
      action: 'membership.created',
      entityType: 'membership',
      entityId: row!.id,
      metadata: {
        plan: 'glacier',
        customerId: customer.id,
        priceCents: input.priceCents,
        billingInterval: input.billingInterval,
        visitsPerYear: row!.visitsPerYear,
      },
    });
    return fresh!;
  });
}

export async function updateGlacier(
  db: Database,
  request: FastifyRequest,
  m: MembershipRow,
  input: GlacierUpdateInput,
): Promise<MembershipRow> {
  if (m.plan !== 'glacier') {
    throw badRequest(
      'Deep Freeze price and schedule follow the plan. Cancel and sign up again to change them.',
    );
  }
  if (m.status === 'canceled') throw conflict('This membership has ended');
  if (input.propertyId) {
    const [property] = await db
      .select({ id: properties.id })
      .from(properties)
      .where(and(eq(properties.id, input.propertyId), eq(properties.customerId, m.customerId)));
    if (!property) throw notFound('Property');
  }
  const { timezone } = await getSettings(db);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(memberships)
      .set({
        ...(input.propertyId !== undefined ? { propertyId: input.propertyId } : {}),
        ...(input.priceCents !== undefined ? { priceCents: input.priceCents } : {}),
        ...(input.billingInterval !== undefined ? { billingInterval: input.billingInterval } : {}),
        ...(input.visitsPerYear !== undefined ? { visitsPerYear: input.visitsPerYear } : {}),
        ...(input.agreementNotes !== undefined
          ? { agreementNotes: input.agreementNotes || null }
          : {}),
      })
      .where(eq(memberships.id, m.id))
      .returning();
    if (input.visitsPerYear !== undefined && input.visitsPerYear !== m.visitsPerYear) {
      // New frequency: replace the visits not yet booked and rebuild the schedule.
      await dropOpenVisits(tx, m.id, localDate(new Date(), timezone));
      await ensureVisitSchedule(tx, m.id);
    }
    await audit(tx, request, {
      action: 'membership.updated',
      entityType: 'membership',
      entityId: m.id,
      metadata: { changes: Object.keys(input) },
    });
    const [fresh] = await tx.select().from(memberships).where(eq(memberships.id, m.id));
    return fresh ?? row!;
  });
}

// ---------------------------------------------------------------------------
// Cancellation
// ---------------------------------------------------------------------------

export function cancelReasonText(
  reason: MembershipCancelReason | undefined,
  comment: string | undefined,
): string | null {
  const parts = [
    reason && (MEMBERSHIP_CANCEL_REASONS as readonly string[]).includes(reason) ? reason : null,
    comment?.trim() || null,
  ].filter(Boolean);
  return parts.length ? parts.join(': ').slice(0, 1000) : null;
}

/** Ends a membership now: status canceled, future open visits removed, written confirmation. */
async function finalizeCancellation(
  tx: DbOrTx,
  m: MembershipRow,
  at: Date,
  reason: string | null,
): Promise<MembershipRow> {
  const { timezone } = await getSettings(tx);
  const [row] = await tx
    .update(memberships)
    .set({
      status: 'canceled',
      canceledAt: at,
      cancelAtPeriodEnd: false,
      cancelRequestedAt: m.cancelRequestedAt ?? at,
      cancelReason: m.cancelReason ?? reason,
    })
    .where(eq(memberships.id, m.id))
    .returning();
  await dropOpenVisits(tx, m.id, localDate(at, timezone));
  await sendMembershipCanceled(tx, row ?? m, at);
  const [fresh] = await tx.select().from(memberships).where(eq(memberships.id, m.id));
  return fresh ?? row ?? m;
}

const INTERVAL_MONTHS: Record<string, number> = { month: 1, quarter: 3, year: 12 };

/**
 * End of the paid period of an agreement billed by invoice (Glacier): periods
 * run in billing intervals from the start date, so this is the first interval
 * boundary after `now`, at local midnight.
 */
export function glacierPeriodEnd(
  m: Pick<MembershipRow, 'startedAt' | 'billingInterval'>,
  now: Date,
  timeZone: string,
): Date {
  const months = INTERVAL_MONTHS[m.billingInterval] ?? 1;
  const start = localDate(m.startedAt ?? now, timeZone);
  // Always counted from the start date (Jan 31 + 3 months = Apr 30, + 6 = Jul 31), never from the clamped previous boundary.
  for (let k = 1; ; k++) {
    const instant = localDateTimeToUtc(addMonths(start, months * k), 0, timeZone);
    if (instant.getTime() > now.getTime()) return instant;
  }
}

/**
 * Cancels a membership. At the end of the paid period by default (benefits
 * continue until then, no refund): Stripe schedules it for Deep Freeze, and
 * for Glacier (billed by invoice) the period end is computed from the
 * agreement's start and billing interval and the worker ends it on that day.
 * At once while still pending (nothing was charged) or when staff choose `immediate`.
 */
export async function cancelMembership(
  deps: AppDeps,
  request: FastifyRequest,
  m: MembershipRow,
  options: { mode: 'period_end' | 'immediate'; reason: string | null },
): Promise<MembershipRow> {
  const { db } = deps;
  if (m.status === 'canceled') throw conflict('This membership is already canceled');
  const now = new Date();
  // Never started (first charge not paid yet): nothing to wait for, end it now at no cost.
  const immediate = options.mode === 'immediate' || m.status === 'pending' || !m.startedAt;

  if (m.stripeSubscriptionId) {
    const stripe = getStripe(deps.config);
    try {
      if (immediate) {
        await stripe.subscriptions.cancel(m.stripeSubscriptionId, {
          prorate: false,
          invoice_now: false,
        });
      } else if (!m.cancelAtPeriodEnd) {
        await stripe.subscriptions.update(m.stripeSubscriptionId, { cancel_at_period_end: true });
      }
    } catch (error) {
      // Already gone in Stripe: finish the cancellation here.
      if (!isStripeMissing(error))
        throw toFriendlyStripeError(error, 'We could not cancel the membership. Please try again.');
    }
  }

  return db.transaction(async (tx) => {
    let row: MembershipRow;
    if (immediate) {
      row = await finalizeCancellation(tx, m, now, options.reason);
    } else {
      // Glacier has no Stripe period: the agreement's own billing interval says when the paid time ends.
      const periodEnd = m.stripeSubscriptionId
        ? m.currentPeriodEnd
        : glacierPeriodEnd(m, now, (await getSettings(tx)).timezone);
      const [updated] = await tx
        .update(memberships)
        .set({
          cancelAtPeriodEnd: true,
          cancelRequestedAt: m.cancelRequestedAt ?? now,
          cancelReason: options.reason ?? m.cancelReason,
          ...(periodEnd ? { currentPeriodEnd: periodEnd } : {}),
        })
        .where(eq(memberships.id, m.id))
        .returning();
      row = updated!;
      await sendMembershipCanceled(tx, row, row.currentPeriodEnd ?? now);
    }
    await audit(tx, request, {
      action: immediate ? 'membership.canceled' : 'membership.cancel_scheduled',
      entityType: 'membership',
      entityId: m.id,
      metadata: {
        plan: m.plan,
        mode: immediate ? 'immediate' : 'period_end',
        endsAt: (row.canceledAt ?? row.currentPeriodEnd)?.toISOString() ?? null,
      },
    });
    return row;
  });
}

/**
 * Worker: ends memberships billed by invoice (no Stripe subscription) whose
 * scheduled cancellation date has come. Stripe-billed ones end through the
 * `customer.subscription.deleted` webhook. Returns how many ended.
 */
export async function endMembershipsAtPeriodEnd(db: Database, now: Date = new Date()): Promise<number> {
  const due = await db
    .select()
    .from(memberships)
    .where(
      and(
        eq(memberships.cancelAtPeriodEnd, true),
        isNull(memberships.stripeSubscriptionId),
        ne(memberships.status, 'canceled'),
        lte(memberships.currentPeriodEnd, now),
      ),
    );
  let ended = 0;
  for (const m of due) {
    await db.transaction(async (tx) => {
      const row = await finalizeCancellation(tx, m, m.currentPeriodEnd ?? now, null);
      await auditSystem(tx, 'system', {
        action: 'membership.canceled',
        entityType: 'membership',
        entityId: row.id,
        metadata: { plan: row.plan, mode: 'period_end_reached', endedAt: (row.canceledAt ?? now).toISOString() },
      });
    });
    ended += 1;
  }
  return ended;
}

/** Switches the card/bank that pays a Deep Freeze membership. */
export async function changeMembershipPaymentMethod(
  deps: AppDeps,
  request: FastifyRequest,
  m: MembershipRow,
  paymentMethodId: string,
): Promise<MembershipRow> {
  const { db } = deps;
  if (m.status === 'canceled') throw conflict('This membership has ended');
  if (!m.stripeSubscriptionId) throw badRequest('This membership is billed by invoice');
  const [method] = await db
    .select()
    .from(savedPaymentMethods)
    .where(
      and(
        eq(savedPaymentMethods.id, paymentMethodId),
        eq(savedPaymentMethods.customerId, m.customerId),
      ),
    );
  if (!method || method.detachedAt) throw notFound('Payment method');
  const stripe = getStripe(deps.config);
  try {
    await stripe.subscriptions.update(m.stripeSubscriptionId, {
      default_payment_method: method.stripePaymentMethodId,
    });
  } catch (error) {
    throw toFriendlyStripeError(error, 'We could not update the payment method. Please try again.');
  }
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(memberships)
      .set({ savedPaymentMethodId: method.id })
      .where(eq(memberships.id, m.id))
      .returning();
    await audit(tx, request, {
      action: 'membership.payment_method_changed',
      entityType: 'membership',
      entityId: m.id,
      metadata: { paymentMethodId: method.id },
    });
    return row!;
  });
}

// ---------------------------------------------------------------------------
// Stripe subscription events
// ---------------------------------------------------------------------------

export function subscriptionIdOfInvoice(invoice: Stripe.Invoice): string | null {
  return idOf(invoice.parent?.subscription_details?.subscription ?? null);
}

async function membershipForSubscription(
  tx: DbOrTx,
  subscriptionId: string,
  metadataMembershipId?: string | null,
): Promise<MembershipRow | null> {
  const [bySub] = await tx
    .select()
    .from(memberships)
    .where(eq(memberships.stripeSubscriptionId, subscriptionId))
    .for('update');
  if (bySub) return bySub;
  if (!metadataMembershipId) return null;
  // The webhook can beat our own update after subscriptions.create.
  const [byMeta] = await tx
    .select()
    .from(memberships)
    .where(eq(memberships.id, metadataMembershipId))
    .for('update');
  if (!byMeta || (byMeta.stripeSubscriptionId && byMeta.stripeSubscriptionId !== subscriptionId))
    return null;
  if (!byMeta.stripeSubscriptionId) {
    await tx
      .update(memberships)
      .set({ stripeSubscriptionId: subscriptionId })
      .where(eq(memberships.id, byMeta.id));
  }
  return { ...byMeta, stripeSubscriptionId: subscriptionId };
}

/** Events can arrive out of order: only a newer event may change the status. */
function isNewer(m: MembershipRow, eventAt: Date): boolean {
  return !m.stripeSyncedAt || eventAt.getTime() >= m.stripeSyncedAt.getTime();
}

function invoicePeriodEnd(invoice: Stripe.Invoice): Date | null {
  let end = 0;
  for (const line of invoice.lines?.data ?? []) end = Math.max(end, line.period?.end ?? 0);
  return end ? new Date(end * 1000) : null;
}

async function membershipMethod(tx: DbOrTx, m: MembershipRow) {
  if (!m.savedPaymentMethodId) return null;
  const [method] = await tx
    .select()
    .from(savedPaymentMethods)
    .where(eq(savedPaymentMethods.id, m.savedPaymentMethodId));
  return method ?? null;
}

/**
 * invoice.paid for a Deep Freeze subscription: record the membership payment
 * (with receipt), start the membership on its first paid charge, or bring it
 * back from past_due. Returns false when the invoice isn't a subscription's.
 */
export async function onSubscriptionInvoicePaid(
  tx: DbOrTx,
  invoice: Stripe.Invoice,
  ctx: { eventAt: Date; paymentIntentId: string | null },
): Promise<boolean> {
  const subscriptionId = subscriptionIdOfInvoice(invoice);
  if (!subscriptionId) return false;
  const m = await membershipForSubscription(
    tx,
    subscriptionId,
    invoice.parent?.subscription_details?.metadata?.membershipId ?? null,
  );
  if (!m) return true;
  const paidAt = invoice.status_transitions?.paid_at
    ? new Date(invoice.status_transitions.paid_at * 1000)
    : ctx.eventAt;

  if (invoice.amount_paid > 0) {
    const method = await membershipMethod(tx, m);
    const [existing] = await tx
      .select()
      .from(payments)
      .where(eq(payments.stripeInvoiceId, invoice.id));
    const [piTaken] = ctx.paymentIntentId
      ? await tx
          .select({ id: payments.id })
          .from(payments)
          .where(eq(payments.stripePaymentIntentId, ctx.paymentIntentId))
      : [];
    const values = {
      status: 'succeeded' as const,
      amountCents: invoice.amount_paid,
      receivedAt: paidAt,
      failureMessage: null,
      ...(method
        ? {
            method: method.type,
            methodBrand: method.type === 'card' ? method.brand : method.bankName,
            methodLast4: method.last4,
          }
        : {}),
      ...(ctx.paymentIntentId && (!piTaken || piTaken.id === existing?.id)
        ? { stripePaymentIntentId: ctx.paymentIntentId }
        : {}),
    };
    let receipt = null;
    if (!existing) {
      const [row] = await tx
        .insert(payments)
        .values({
          customerId: m.customerId,
          membershipId: m.id,
          method: method?.type ?? 'card',
          channel: 'membership',
          stripeInvoiceId: invoice.id,
          ...values,
        })
        .returning();
      receipt = row ?? null;
    } else if (existing.status !== 'succeeded' && existing.status !== 'refunded') {
      const [row] = await tx
        .update(payments)
        .set(values)
        .where(eq(payments.id, existing.id))
        .returning();
      receipt = row ?? null;
    }
    if (receipt) {
      await sendReceipt(tx, receipt);
      await auditSystem(tx, 'stripe', {
        action: 'payment.succeeded',
        entityType: 'payment',
        entityId: receipt.id,
        metadata: {
          membershipId: m.id,
          amountCents: invoice.amount_paid,
          stripeInvoiceId: invoice.id,
        },
      });
    }
  }

  // The $0 trial invoice at sign-up isn't a payment: the membership starts with the first real charge.
  const realCharge = invoice.amount_paid > 0 || invoice.billing_reason !== 'subscription_create';
  if (m.status === 'canceled' || !realCharge) return true;

  const periodEnd = invoicePeriodEnd(invoice);
  const patch: Partial<typeof memberships.$inferInsert> = {};
  if (periodEnd && (!m.currentPeriodEnd || periodEnd > m.currentPeriodEnd))
    patch.currentPeriodEnd = periodEnd;
  const activating = !m.startedAt;
  if (activating) {
    Object.assign(patch, { status: 'active', startedAt: paidAt, pastDueSince: null });
  } else if (isNewer(m, ctx.eventAt) && (m.status === 'past_due' || m.status === 'pending')) {
    Object.assign(patch, { status: 'active', pastDueSince: null });
  }
  if (isNewer(m, ctx.eventAt)) patch.stripeSyncedAt = ctx.eventAt;
  if (Object.keys(patch).length > 0)
    await tx.update(memberships).set(patch).where(eq(memberships.id, m.id));
  await ensureVisitSchedule(tx, m.id);
  if (activating) {
    const [fresh] = await tx.select().from(memberships).where(eq(memberships.id, m.id));
    await sendMembershipStarted(tx, fresh!);
    await auditSystem(tx, 'stripe', {
      action: 'membership.activated',
      entityType: 'membership',
      entityId: m.id,
      metadata: { startedAt: paidAt.toISOString() },
    });
  } else if (patch.status === 'active') {
    await auditSystem(tx, 'stripe', {
      action: 'membership.reactivated',
      entityType: 'membership',
      entityId: m.id,
    });
  }
  return true;
}

/**
 * invoice.payment_failed for a subscription: record the failed membership
 * charge, mark the membership past_due (benefits keep applying for the grace
 * days) and tell the customer once per invoice.
 */
export async function onSubscriptionInvoiceFailed(
  tx: DbOrTx,
  invoice: Stripe.Invoice,
  ctx: { eventAt: Date },
): Promise<boolean> {
  const subscriptionId = subscriptionIdOfInvoice(invoice);
  if (!subscriptionId) return false;
  const m = await membershipForSubscription(
    tx,
    subscriptionId,
    invoice.parent?.subscription_details?.metadata?.membershipId ?? null,
  );
  if (!m || invoice.amount_due <= 0) return true;

  const failureMessage = 'The automatic membership payment did not go through';
  const [existing] = await tx
    .select()
    .from(payments)
    .where(eq(payments.stripeInvoiceId, invoice.id));
  let payment = existing ?? null;
  if (!existing) {
    const method = await membershipMethod(tx, m);
    const [row] = await tx
      .insert(payments)
      .values({
        customerId: m.customerId,
        membershipId: m.id,
        method: method?.type ?? 'card',
        methodBrand: method ? (method.type === 'card' ? method.brand : method.bankName) : null,
        methodLast4: method?.last4 ?? null,
        channel: 'membership',
        status: 'failed',
        amountCents: invoice.amount_due,
        stripeInvoiceId: invoice.id,
        failureMessage,
      })
      .returning();
    payment = row ?? null;
  } else if (existing.status === 'pending' || existing.status === 'processing') {
    const [row] = await tx
      .update(payments)
      .set({ status: 'failed', failureMessage })
      .where(eq(payments.id, existing.id))
      .returning();
    payment = row ?? existing;
  }
  if (existing?.status === 'succeeded' || existing?.status === 'refunded') return true;

  if (m.status !== 'canceled' && isNewer(m, ctx.eventAt)) {
    const patch: Partial<typeof memberships.$inferInsert> = { stripeSyncedAt: ctx.eventAt };
    if (m.status === 'active' || m.status === 'pending') {
      patch.status = 'past_due';
      patch.pastDueSince = m.pastDueSince ?? ctx.eventAt;
    }
    await tx.update(memberships).set(patch).where(eq(memberships.id, m.id));
  }
  if (payment) await sendPaymentFailed(tx, payment, `payment_failed:stripe_invoice:${invoice.id}`);
  await auditSystem(tx, 'stripe', {
    action: 'membership.payment_failed',
    entityType: 'membership',
    entityId: m.id,
    metadata: {
      stripeInvoiceId: invoice.id,
      amountCents: invoice.amount_due,
      attempt: invoice.attempt_count,
    },
  });
  return true;
}

/** customer.subscription.updated: period, price, payment method, scheduled cancellation and status. */
export async function onSubscriptionUpdated(
  tx: DbOrTx,
  sub: Stripe.Subscription,
  ctx: { eventAt: Date },
): Promise<void> {
  const m = await membershipForSubscription(tx, sub.id, sub.metadata?.membershipId ?? null);
  if (!m || m.status === 'canceled') return;
  if (sub.status === 'canceled' || sub.status === 'incomplete_expired') {
    await finalizeCancellation(
      tx,
      m,
      sub.ended_at ? new Date(sub.ended_at * 1000) : ctx.eventAt,
      null,
    );
    return;
  }
  const patch: Partial<typeof memberships.$inferInsert> = {};
  const periodEnd = periodEndOf(sub);
  if (
    periodEnd &&
    (!m.currentPeriodEnd || periodEnd > m.currentPeriodEnd || m.status === 'pending')
  ) {
    patch.currentPeriodEnd = periodEnd;
  }
  const unitAmount = sub.items?.data?.[0]?.price?.unit_amount;
  if (typeof unitAmount === 'number') patch.priceCents = unitAmount;
  const pmId = idOf(sub.default_payment_method);
  if (pmId) {
    const [method] = await tx
      .select({ id: savedPaymentMethods.id })
      .from(savedPaymentMethods)
      .where(
        and(
          eq(savedPaymentMethods.stripePaymentMethodId, pmId),
          eq(savedPaymentMethods.customerId, m.customerId),
        ),
      );
    if (method) patch.savedPaymentMethodId = method.id;
  }
  const cancelScheduled = sub.cancel_at_period_end || sub.cancel_at !== null;
  patch.cancelAtPeriodEnd = cancelScheduled;
  if (cancelScheduled && !m.cancelRequestedAt) patch.cancelRequestedAt = ctx.eventAt;
  if (!cancelScheduled && m.cancelAtPeriodEnd) patch.cancelRequestedAt = null;

  if (isNewer(m, ctx.eventAt)) {
    patch.stripeSyncedAt = ctx.eventAt;
    if ((sub.status === 'past_due' || sub.status === 'unpaid') && m.status === 'active') {
      patch.status = 'past_due';
      patch.pastDueSince = m.pastDueSince ?? ctx.eventAt;
    } else if (
      sub.status === 'active' &&
      m.startedAt &&
      (m.status === 'past_due' || m.status === 'paused')
    ) {
      patch.status = 'active';
      patch.pastDueSince = null;
    } else if (sub.status === 'paused' && m.status !== 'pending') {
      patch.status = 'paused';
    }
  }
  const [row] = await tx.update(memberships).set(patch).where(eq(memberships.id, m.id)).returning();
  // Canceled from the Stripe dashboard: confirm in writing like any cancellation.
  if (cancelScheduled && !m.cancelAtPeriodEnd && row)
    await sendMembershipCanceled(tx, row, row.currentPeriodEnd ?? ctx.eventAt);
}

/** customer.subscription.deleted: the membership has ended. */
export async function onSubscriptionDeleted(
  tx: DbOrTx,
  sub: Stripe.Subscription,
  ctx: { eventAt: Date },
): Promise<void> {
  const m = await membershipForSubscription(tx, sub.id, sub.metadata?.membershipId ?? null);
  if (!m || m.status === 'canceled') return;
  const endedAt = sub.ended_at ? new Date(sub.ended_at * 1000) : ctx.eventAt;
  await finalizeCancellation(tx, m, endedAt, null);
  await auditSystem(tx, 'stripe', {
    action: 'membership.ended',
    entityType: 'membership',
    entityId: m.id,
    metadata: { endedAt: endedAt.toISOString() },
  });
}
