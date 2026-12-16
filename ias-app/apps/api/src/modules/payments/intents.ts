/**
 * Paying invoices: Stripe PaymentIntents for the current balance (portal and
 * on-site), cash/check recorded by the office, refunds, and payment lists.
 * Amounts always come from the database, never from the client.
 */
import { and, count, desc, eq, inArray, lt, ne, or, type SQL } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import {
  formatMoney,
  type OfflinePaymentInput,
  type Page,
  type PaymentDto,
  type PaymentIntentResponse,
  type PaymentListQuery,
  type RefundInput,
  type RefundResponse,
  type TeamPaymentDto,
} from '@ias/shared';
import type { AppDeps } from '../../context';
import type { Database, DbOrTx } from '../../db/client';
import { invoices, payments, savedPaymentMethods } from '../../db/schema';
import { audit, auditSystem } from '../../lib/audit';
import { badRequest, conflict, notFound } from '../../lib/errors';
import {
  getPublishableKey,
  getStripe,
  isStripeConfigured,
  toFriendlyStripeError,
  type Stripe,
} from '../../lib/stripe';
import { recalculateInvoicePaymentStatus } from '../invoices/service';
import {
  assertPayable,
  cancelIntent,
  cancelOpenIntentsQuietly,
  ensureStripeCustomer,
  idOf,
  invoiceBalance,
  refreshOpenIntents,
  sendReceipt,
  type InvoiceForPayment,
  type PaymentRow,
} from './core';
import { toPaymentDto, toTeamPaymentDto } from './dto';

const PORTAL_METHOD_TYPES = ['card', 'us_bank_account'];
const TEAM_METHOD_TYPES = ['card'];

function sameTypes(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((t) => b.includes(t));
}

export interface CreateIntentInput {
  invoice: InvoiceForPayment;
  channel: 'portal' | 'team';
  savedPaymentMethodId?: string | undefined;
  /** Who is paying: the portal user (customer app) or the staff member collecting on site. */
  portalUserId?: string | null;
  staffId?: string | null;
}

/**
 * A PaymentIntent for the invoice's current balance. Reuses the open intent
 * of the same channel when the amount still matches; intents created for an
 * older balance are canceled so the customer can never pay twice.
 */
export async function createInvoicePaymentIntent(
  deps: AppDeps,
  input: CreateIntentInput,
): Promise<PaymentIntentResponse> {
  const { db, config } = deps;
  const stripe = getStripe(config);
  const publishableKey = getPublishableKey(config);
  const { invoice, channel } = input;
  assertPayable(invoice);
  const methodTypes = channel === 'portal' ? PORTAL_METHOD_TYPES : TEAM_METHOD_TYPES;

  let savedStripeId: string | null = null;
  if (input.savedPaymentMethodId) {
    const [saved] = await db
      .select()
      .from(savedPaymentMethods)
      .where(
        and(
          eq(savedPaymentMethods.id, input.savedPaymentMethodId),
          eq(savedPaymentMethods.customerId, invoice.customerId),
        ),
      );
    if (!saved || saved.detachedAt) throw notFound('Payment method');
    if (!methodTypes.includes(saved.type))
      throw badRequest('This payment method cannot be used here');
    savedStripeId = saved.stripePaymentMethodId;
  }

  const payer = {
    paidByPortalUserId: input.portalUserId ?? null,
    receivedById: input.staffId ?? null,
  };

  try {
    const stripeCustomerId = await ensureStripeCustomer(db, stripe, invoice.customerId);
    const open = await refreshOpenIntents(db, stripe, invoice.id);
    const balance = await invoiceBalance(db, invoice.id, invoice.totalCents);
    const reusable =
      balance.payableCents > 0
        ? open.find(
            (o) =>
              o.row.channel === channel &&
              o.pi.amount === balance.payableCents &&
              o.pi.currency === 'usd' &&
              sameTypes(o.pi.payment_method_types, methodTypes),
          )
        : undefined;
    for (const o of open) if (o !== reusable) await cancelIntent(db, stripe, o);
    if (balance.payableCents <= 0) {
      throw conflict(
        balance.processingCents > 0
          ? 'A payment for this invoice is already being processed'
          : 'This invoice is already paid',
      );
    }

    if (reusable) {
      let pi = reusable.pi;
      if (savedStripeId && idOf(pi.payment_method) !== savedStripeId) {
        pi = await stripe.paymentIntents.update(pi.id, { payment_method: savedStripeId });
      }
      await db
        .update(payments)
        .set({ status: 'pending', failureMessage: null, amountCents: pi.amount, ...payer })
        .where(eq(payments.id, reusable.row.id));
      return intentResponse(reusable.row.id, pi, publishableKey);
    }

    const [{ n } = { n: 0 }] = await db
      .select({ n: count() })
      .from(payments)
      .where(eq(payments.invoiceId, invoice.id));
    const params: Stripe.PaymentIntentCreateParams = {
      amount: balance.payableCents,
      currency: 'usd',
      customer: stripeCustomerId,
      payment_method_types: methodTypes,
      description: `Invoice INV-${invoice.number}`,
      metadata: {
        invoiceId: invoice.id,
        customerId: invoice.customerId,
        channel,
        invoiceNumber: String(invoice.number),
      },
      ...(savedStripeId ? { payment_method: savedStripeId } : {}),
      ...(channel === 'portal'
        ? {
            payment_method_options: {
              us_bank_account: {
                verification_method: 'automatic',
                financial_connections: { permissions: ['payment_method'] },
              },
            },
          }
        : {}),
    };
    const pi = await stripe.paymentIntents.create(params, {
      idempotencyKey: `ias-pi-${channel}-${invoice.id}-${balance.payableCents}-${n}-${savedStripeId ?? 'new'}`,
    });
    const [inserted] = await db
      .insert(payments)
      .values({
        invoiceId: invoice.id,
        customerId: invoice.customerId,
        method: 'card',
        channel,
        status: 'pending',
        amountCents: pi.amount,
        stripePaymentIntentId: pi.id,
        ...payer,
      })
      .onConflictDoNothing({ target: payments.stripePaymentIntentId })
      .returning({ id: payments.id });
    const paymentId =
      inserted?.id ??
      (
        await db
          .select({ id: payments.id })
          .from(payments)
          .where(eq(payments.stripePaymentIntentId, pi.id))
      )[0]?.id;
    if (!paymentId) throw new Error('Payment row missing after insert');
    return intentResponse(paymentId, pi, publishableKey);
  } catch (error) {
    throw toFriendlyStripeError(error);
  }
}

function intentResponse(
  paymentId: string,
  pi: Stripe.PaymentIntent,
  publishableKey: string,
): PaymentIntentResponse {
  if (!pi.client_secret) throw new Error('PaymentIntent without client secret');
  return {
    paymentId,
    clientSecret: pi.client_secret,
    publishableKey,
    amountCents: pi.amount,
    currency: 'usd',
    paymentMethodTypes: pi.payment_method_types,
  };
}

/** Cash, check or other payment received by the office or a technician. */
export async function recordOfflinePayment(
  deps: AppDeps,
  request: FastifyRequest,
  invoice: InvoiceForPayment,
  input: OfflinePaymentInput,
  staffId: string,
): Promise<TeamPaymentDto> {
  const { db } = deps;
  const payment = await db.transaction(async (tx) => {
    // Lock the invoice so two people can't record the same balance at once.
    const [locked] = await tx
      .select({ status: invoices.status, totalCents: invoices.totalCents })
      .from(invoices)
      .where(eq(invoices.id, invoice.id))
      .for('update');
    if (!locked) throw notFound('Invoice');
    assertPayable(locked);
    const balance = await invoiceBalance(tx, invoice.id, locked.totalCents);
    if (input.amountCents > balance.payableCents) {
      const message =
        balance.payableCents > 0
          ? `The balance due is ${formatMoney(balance.payableCents)}`
          : 'There is no balance left to pay';
      throw badRequest(message, { amountCents: [message] });
    }
    const now = new Date();
    const [row] = await tx
      .insert(payments)
      .values({
        invoiceId: invoice.id,
        customerId: invoice.customerId,
        method: input.method,
        channel: 'offline',
        status: 'succeeded',
        amountCents: input.amountCents,
        reference: input.reference || null,
        receivedById: staffId,
        receivedAt: now,
      })
      .returning();
    await recalculateInvoicePaymentStatus(tx, invoice.id);
    await sendReceipt(tx, row!);
    await audit(tx, request, {
      action: 'payment.recorded_offline',
      entityType: 'payment',
      entityId: row!.id,
      metadata: { invoiceId: invoice.id, method: input.method, amountCents: input.amountCents },
    });
    return row!;
  });
  if (isStripeConfigured(deps.config)) {
    await cancelOpenIntentsQuietly(db, getStripe(deps.config), invoice.id, deps.log);
  }
  return toTeamPaymentDto(payment, invoice.number);
}

/**
 * Owner-only refund. Card and bank payments go back through Stripe (the
 * payment row is updated by the charge.refunded webhook); cash and check
 * refunds are recorded at once.
 */
export async function refundPayment(
  deps: AppDeps,
  request: FastifyRequest,
  paymentId: string,
  input: RefundInput,
): Promise<RefundResponse> {
  const { db, config } = deps;
  const [payment] = await db.select().from(payments).where(eq(payments.id, paymentId));
  if (!payment) throw notFound('Payment');
  if (payment.status === 'refunded') throw conflict('This payment was already refunded');
  if (payment.status !== 'succeeded') throw conflict('Only completed payments can be refunded');
  const refundable = payment.amountCents - payment.refundedCents;
  const amount = input.amountCents ?? refundable;
  if (amount > refundable) {
    const message = `You can refund up to ${formatMoney(refundable)}`;
    throw badRequest(message, { amountCents: [message] });
  }
  const invoiceNumber = await invoiceNumberFor(db, payment.invoiceId);

  if (payment.method === 'card' || payment.method === 'us_bank_account') {
    if (!payment.stripePaymentIntentId && !payment.stripeChargeId) {
      throw conflict('This payment has no Stripe record. Refund it from the Stripe dashboard.');
    }
    const stripe = getStripe(config);
    let refund: Stripe.Refund;
    try {
      refund = await stripe.refunds.create(
        {
          ...(payment.stripePaymentIntentId
            ? { payment_intent: payment.stripePaymentIntentId }
            : { charge: payment.stripeChargeId! }),
          amount,
          reason: 'requested_by_customer',
          metadata: { paymentId: payment.id },
        },
        { idempotencyKey: `ias-refund-${payment.id}-${payment.refundedCents}-${amount}` },
      );
    } catch (error) {
      throw toFriendlyStripeError(error, 'The refund could not be processed');
    }
    await audit(db, request, {
      action: 'payment.refund_requested',
      entityType: 'payment',
      entityId: payment.id,
      metadata: { amountCents: amount, refundId: refund.id, reason: input.reason ?? null },
    });
    const status =
      refund.status === 'succeeded'
        ? 'succeeded'
        : refund.status === 'failed' || refund.status === 'canceled'
          ? 'failed'
          : 'pending';
    return {
      payment: toTeamPaymentDto(payment, invoiceNumber),
      refund: { amountCents: amount, status },
    };
  }

  const updated = await db.transaction(async (tx) => {
    const refundedCents = payment.refundedCents + amount;
    const [row] = await tx
      .update(payments)
      .set({
        refundedCents,
        status: refundedCents >= payment.amountCents ? 'refunded' : 'succeeded',
      })
      .where(and(eq(payments.id, payment.id), eq(payments.refundedCents, payment.refundedCents)))
      .returning();
    if (!row) throw conflict('This payment just changed. Please reload and try again.');
    if (row.invoiceId) await recalculateInvoicePaymentStatus(tx, row.invoiceId);
    await audit(tx, request, {
      action: 'payment.refunded',
      entityType: 'payment',
      entityId: row.id,
      metadata: { amountCents: amount, method: row.method, reason: input.reason ?? null },
    });
    return row;
  });
  return {
    payment: toTeamPaymentDto(updated, invoiceNumber),
    refund: { amountCents: amount, status: 'succeeded' },
  };
}

/** charge.refunded: record what Stripe refunded (cumulative) and recalculate the invoice. */
export async function applyChargeRefund(tx: DbOrTx, charge: Stripe.Charge): Promise<void> {
  const piId = idOf(charge.payment_intent);
  const [payment] = await tx
    .select()
    .from(payments)
    .where(
      piId ? eq(payments.stripePaymentIntentId, piId) : eq(payments.stripeChargeId, charge.id),
    );
  if (!payment) return;
  const refundedCents = Math.min(
    payment.amountCents,
    Math.max(payment.refundedCents, charge.amount_refunded),
  );
  if (refundedCents === payment.refundedCents) return;
  const status = refundedCents >= payment.amountCents ? 'refunded' : payment.status;
  await tx.update(payments).set({ refundedCents, status }).where(eq(payments.id, payment.id));
  if (payment.invoiceId) await recalculateInvoicePaymentStatus(tx, payment.invoiceId);
  await auditSystem(tx, 'stripe', {
    action: 'payment.refunded',
    entityType: 'payment',
    entityId: payment.id,
    metadata: { refundedCents, chargeId: charge.id },
  });
}

async function invoiceNumberFor(db: DbOrTx, invoiceId: string | null): Promise<number | null> {
  if (!invoiceId) return null;
  const [row] = await db
    .select({ number: invoices.number })
    .from(invoices)
    .where(eq(invoices.id, invoiceId));
  return row?.number ?? null;
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

function encodeCursor(row: { createdAt: Date; id: string }): string {
  return Buffer.from(`${row.createdAt.toISOString()}|${row.id}`).toString('base64url');
}

function decodeCursor(cursor: string | undefined): { createdAt: Date; id: string } | null {
  if (!cursor) return null;
  const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const createdAt = new Date(at ?? '');
  if (!id || Number.isNaN(createdAt.getTime()) || !/^[0-9a-f-]{36}$/.test(id))
    throw badRequest('Invalid cursor');
  return { createdAt, id };
}

async function pagePayments(
  db: Database,
  where: SQL[],
  query: { cursor?: string | undefined; limit: number },
): Promise<{ rows: (PaymentRow & { invoiceNumber: number | null })[]; nextCursor: string | null }> {
  const cursor = decodeCursor(query.cursor);
  if (cursor) {
    where.push(
      or(
        lt(payments.createdAt, cursor.createdAt),
        and(eq(payments.createdAt, cursor.createdAt), lt(payments.id, cursor.id)),
      )!,
    );
  }
  const rows = await db
    .select({ payment: payments, invoiceNumber: invoices.number })
    .from(payments)
    .leftJoin(invoices, eq(invoices.id, payments.invoiceId))
    .where(and(...where))
    .orderBy(desc(payments.createdAt), desc(payments.id))
    .limit(query.limit + 1);
  const page = rows
    .slice(0, query.limit)
    .map((r) => ({ ...r.payment, invoiceNumber: r.invoiceNumber ?? null }));
  const last = page[page.length - 1];
  return { rows: page, nextCursor: rows.length > query.limit && last ? encodeCursor(last) : null };
}

/** The customer's payment history (open intents and canceled attempts are hidden). */
export async function listPortalPayments(
  db: Database,
  customerId: string,
  query: { cursor?: string | undefined; limit: number; invoiceId?: string | undefined },
): Promise<Page<PaymentDto>> {
  const { rows, nextCursor } = await pagePayments(
    db,
    [
      eq(payments.customerId, customerId),
      inArray(payments.status, ['succeeded', 'processing', 'failed', 'refunded']),
      ...(query.invoiceId ? [eq(payments.invoiceId, query.invoiceId)] : []),
    ],
    query,
  );
  return { items: rows.map((r) => toPaymentDto(r, r.invoiceNumber)), nextCursor };
}

export async function listTeamPayments(
  db: Database,
  query: PaymentListQuery,
): Promise<Page<TeamPaymentDto>> {
  const where: SQL[] = [];
  if (query.invoiceId) where.push(eq(payments.invoiceId, query.invoiceId));
  if (query.customerId) where.push(eq(payments.customerId, query.customerId));
  if (query.membershipId) where.push(eq(payments.membershipId, query.membershipId));
  if (query.status) where.push(eq(payments.status, query.status));
  else where.push(ne(payments.status, 'canceled'));
  const { rows, nextCursor } = await pagePayments(db, where, query);
  return { items: rows.map((r) => toTeamPaymentDto(r, r.invoiceNumber)), nextCursor };
}
