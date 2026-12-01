/**
 * Saved cards and bank accounts (Stripe SetupIntents, off-session usage) and
 * the autopay switch (card-on-file authorization).
 */
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import {
  AUTOPAY_TERMS_VERSION,
  type AutopayInput,
  type SavedPaymentMethodDto,
  type SetupIntentResponse,
} from '@ias/shared';
import type { AppDeps } from '../../context';
import type { Database, DbOrTx } from '../../db/client';
import { customers, memberships, savedPaymentMethods } from '../../db/schema';
import { audit, auditSystem } from '../../lib/audit';
import { conflict, notFound } from '../../lib/errors';
import {
  getPublishableKey,
  getStripe,
  isStripeError,
  isStripeMissing,
  toFriendlyStripeError,
  type Stripe,
} from '../../lib/stripe';
import { ensureStripeCustomer, idOf, methodKind } from './core';
import { toSavedPaymentMethodDto } from './dto';

type SavedMethodRow = typeof savedPaymentMethods.$inferSelect;

/** Starts "add a card or bank account" in the client app (Stripe Payment Element + confirmSetup). */
export async function createSetupIntent(
  deps: AppDeps,
  customerId: string,
  portalUserId: string | null,
): Promise<SetupIntentResponse> {
  const stripe = getStripe(deps.config);
  const publishableKey = getPublishableKey(deps.config);
  try {
    const stripeCustomerId = await ensureStripeCustomer(deps.db, stripe, customerId);
    const intent = await stripe.setupIntents.create(
      {
        customer: stripeCustomerId,
        usage: 'off_session',
        payment_method_types: ['card', 'us_bank_account'],
        payment_method_options: {
          us_bank_account: {
            verification_method: 'automatic',
            financial_connections: { permissions: ['payment_method'] },
          },
        },
        metadata: { customerId, ...(portalUserId ? { portalUserId } : {}) },
      },
      { idempotencyKey: `ias-seti-${customerId}-${randomUUID()}` },
    );
    if (!intent.client_secret) throw new Error('SetupIntent without client secret');
    return { setupIntentId: intent.id, clientSecret: intent.client_secret, publishableKey };
  } catch (error) {
    throw toFriendlyStripeError(error, 'We could not start adding your payment method');
  }
}

/**
 * Saves (or refreshes) a Stripe PaymentMethod for our customer. Used by the
 * setup_intent.succeeded webhook and by the app right after confirmSetup.
 * Returns null for types we don't support or methods of another customer.
 */
export async function saveStripePaymentMethod(
  tx: DbOrTx,
  customerId: string,
  pm: Stripe.PaymentMethod,
  actor: { request: FastifyRequest } | { system: true },
): Promise<SavedMethodRow | null> {
  const type = methodKind(pm.type);
  if (!type) return null;
  const details = {
    type,
    brand: pm.card?.brand ?? null,
    last4: pm.card?.last4 ?? pm.us_bank_account?.last4 ?? null,
    expMonth: pm.card?.exp_month ?? null,
    expYear: pm.card?.exp_year ?? null,
    bankName: pm.us_bank_account?.bank_name ?? null,
  };
  const [existing] = await tx
    .select()
    .from(savedPaymentMethods)
    .where(eq(savedPaymentMethods.stripePaymentMethodId, pm.id));
  if (existing) {
    if (existing.customerId !== customerId) return null;
    const [row] = await tx
      .update(savedPaymentMethods)
      .set({ ...details, detachedAt: null })
      .where(eq(savedPaymentMethods.id, existing.id))
      .returning();
    return row ?? existing;
  }
  const [hasDefault] = await tx
    .select({ id: savedPaymentMethods.id })
    .from(savedPaymentMethods)
    .where(
      and(
        eq(savedPaymentMethods.customerId, customerId),
        eq(savedPaymentMethods.isDefault, true),
        isNull(savedPaymentMethods.detachedAt),
      ),
    )
    .limit(1);
  const [row] = await tx
    .insert(savedPaymentMethods)
    .values({ customerId, stripePaymentMethodId: pm.id, ...details, isDefault: !hasDefault })
    .onConflictDoNothing({ target: savedPaymentMethods.stripePaymentMethodId })
    .returning();
  if (!row) {
    const [again] = await tx
      .select()
      .from(savedPaymentMethods)
      .where(eq(savedPaymentMethods.stripePaymentMethodId, pm.id));
    return again && again.customerId === customerId ? again : null;
  }
  const entry = {
    action: 'payment_method.saved',
    entityType: 'customer',
    entityId: customerId,
    metadata: { paymentMethodId: row.id, type, brand: details.brand, last4: details.last4 },
  };
  if ('request' in actor) await audit(tx, actor.request, entry);
  else await auditSystem(tx, 'stripe', entry);
  return row;
}

/** Our customer id for a Stripe customer id. */
export async function customerIdForStripe(
  db: DbOrTx,
  stripeCustomerId: string | null,
): Promise<string | null> {
  if (!stripeCustomerId) return null;
  const [row] = await db
    .select({ id: customers.id })
    .from(customers)
    .where(eq(customers.stripeCustomerId, stripeCustomerId));
  return row?.id ?? null;
}

/** setup_intent.succeeded: store the new method (brand/last4/expiry only). */
export async function saveMethodFromSetupIntent(
  tx: DbOrTx,
  intent: Stripe.SetupIntent,
  pm: Stripe.PaymentMethod | null,
): Promise<void> {
  if (!pm) return;
  const customerId = await customerIdForStripe(tx, idOf(intent.customer));
  if (!customerId) return;
  if (intent.metadata?.customerId && intent.metadata.customerId !== customerId) return;
  await saveStripePaymentMethod(tx, customerId, pm, { system: true });
}

/** payment_method.detached (removed in Stripe): stop using it here too. */
export async function markMethodDetached(tx: DbOrTx, stripePaymentMethodId: string): Promise<void> {
  const [row] = await tx
    .update(savedPaymentMethods)
    .set({ detachedAt: new Date(), autopayEnabled: false, isDefault: false })
    .where(
      and(
        eq(savedPaymentMethods.stripePaymentMethodId, stripePaymentMethodId),
        isNull(savedPaymentMethods.detachedAt),
      ),
    )
    .returning();
  if (!row) return;
  await promoteDefault(tx, row.customerId);
  await auditSystem(tx, 'stripe', {
    action: 'payment_method.detached',
    entityType: 'customer',
    entityId: row.customerId,
    metadata: { paymentMethodId: row.id },
  });
}

/** After the app's confirmSetup(): fetch the SetupIntent and save the method without waiting for the webhook. */
export async function confirmSetupIntent(
  deps: AppDeps,
  request: FastifyRequest,
  customerId: string,
  setupIntentId: string,
): Promise<SavedPaymentMethodDto> {
  const { db } = deps;
  const stripe = getStripe(deps.config);
  let intent: Stripe.SetupIntent;
  let pm: Stripe.PaymentMethod | null = null;
  try {
    intent = await stripe.setupIntents.retrieve(setupIntentId);
  } catch (error) {
    if (isStripeMissing(error)) throw notFound('Payment method setup');
    throw toFriendlyStripeError(error);
  }
  const [customer] = await db
    .select({ stripeCustomerId: customers.stripeCustomerId })
    .from(customers)
    .where(eq(customers.id, customerId));
  if (!customer?.stripeCustomerId || idOf(intent.customer) !== customer.stripeCustomerId) {
    throw notFound('Payment method setup');
  }
  if (intent.status === 'processing') {
    throw conflict(
      'Your bank is confirming the account. We will add it as soon as it is verified.',
    );
  }
  if (intent.status === 'requires_action')
    throw conflict('Please finish verifying your bank account to add it.');
  if (intent.status !== 'succeeded')
    throw conflict('The payment method was not saved. Please try again.');
  const pmId = idOf(intent.payment_method);
  if (!pmId) throw conflict('The payment method was not saved. Please try again.');
  try {
    pm =
      typeof intent.payment_method === 'object' && intent.payment_method
        ? intent.payment_method
        : await stripe.paymentMethods.retrieve(pmId);
  } catch (error) {
    throw toFriendlyStripeError(error);
  }
  const row = await db.transaction((tx) =>
    saveStripePaymentMethod(tx, customerId, pm!, { request }),
  );
  if (!row) throw conflict('This type of payment method is not accepted');
  const used = await methodsUsedByMemberships(db, [row.id]);
  return toSavedPaymentMethodDto(row, used.has(row.id));
}

/** Saved methods paying a membership that is still running (not ending at period end). */
async function methodsUsedByMemberships(db: DbOrTx, methodIds: string[]): Promise<Set<string>> {
  if (methodIds.length === 0) return new Set();
  const rows = await db
    .select({ id: memberships.savedPaymentMethodId })
    .from(memberships)
    .where(
      and(
        inArray(memberships.savedPaymentMethodId, methodIds),
        ne(memberships.status, 'canceled'),
        eq(memberships.cancelAtPeriodEnd, false),
      ),
    );
  return new Set(rows.map((r) => r.id).filter((id): id is string => id !== null));
}

export async function listSavedMethods(
  db: DbOrTx,
  customerId: string,
): Promise<SavedPaymentMethodDto[]> {
  const rows = await db
    .select()
    .from(savedPaymentMethods)
    .where(
      and(eq(savedPaymentMethods.customerId, customerId), isNull(savedPaymentMethods.detachedAt)),
    )
    .orderBy(desc(savedPaymentMethods.isDefault), desc(savedPaymentMethods.createdAt));
  const used = await methodsUsedByMemberships(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => toSavedPaymentMethodDto(r, used.has(r.id)));
}

async function activeMethod(
  db: DbOrTx,
  customerId: string,
  methodId: string,
): Promise<SavedMethodRow> {
  const [row] = await db
    .select()
    .from(savedPaymentMethods)
    .where(
      and(
        eq(savedPaymentMethods.id, methodId),
        eq(savedPaymentMethods.customerId, customerId),
        isNull(savedPaymentMethods.detachedAt),
      ),
    );
  if (!row) throw notFound('Payment method');
  return row;
}

async function promoteDefault(tx: DbOrTx, customerId: string): Promise<void> {
  const active = await tx
    .select({ id: savedPaymentMethods.id, isDefault: savedPaymentMethods.isDefault })
    .from(savedPaymentMethods)
    .where(
      and(eq(savedPaymentMethods.customerId, customerId), isNull(savedPaymentMethods.detachedAt)),
    )
    .orderBy(desc(savedPaymentMethods.createdAt));
  if (active.length === 0 || active.some((m) => m.isDefault)) return;
  await tx
    .update(savedPaymentMethods)
    .set({ isDefault: true })
    .where(eq(savedPaymentMethods.id, active[0]!.id));
}

/** Removes a saved method (detached in Stripe too). Not allowed while it pays a running membership. */
export async function removeSavedMethod(
  deps: AppDeps,
  request: FastifyRequest,
  customerId: string,
  methodId: string,
): Promise<void> {
  const { db } = deps;
  const method = await activeMethod(db, customerId, methodId);
  const used = await methodsUsedByMemberships(db, [method.id]);
  if (used.has(method.id)) {
    throw conflict(
      'This payment method pays your Deep Freeze membership. Choose another one for the membership first.',
    );
  }
  const stripe = getStripe(deps.config);
  try {
    await stripe.paymentMethods.detach(method.stripePaymentMethodId);
  } catch (error) {
    // Already gone or already detached in Stripe: just finish here.
    if (!isStripeError(error) || (error.statusCode !== 404 && error.statusCode !== 400))
      throw toFriendlyStripeError(error);
  }
  await db.transaction(async (tx) => {
    await tx
      .update(savedPaymentMethods)
      .set({ detachedAt: new Date(), autopayEnabled: false, isDefault: false })
      .where(eq(savedPaymentMethods.id, method.id));
    await promoteDefault(tx, customerId);
    await audit(tx, request, {
      action: 'payment_method.removed',
      entityType: 'customer',
      entityId: customerId,
      metadata: { paymentMethodId: method.id, autopayWasOn: method.autopayEnabled },
    });
  });
}

/**
 * Turns autopay on (records who authorized it, when, and which wording) or
 * off. Only one method pays automatically at a time.
 */
export async function setAutopay(
  db: Database,
  request: FastifyRequest,
  customerId: string,
  input: Pick<AutopayInput, 'paymentMethodId' | 'enabled'>,
  portalUserId: string | null,
): Promise<SavedPaymentMethodDto[]> {
  const method = await activeMethod(db, customerId, input.paymentMethodId);
  await db.transaction(async (tx) => {
    if (input.enabled) {
      await tx
        .update(savedPaymentMethods)
        .set({ autopayEnabled: false })
        .where(
          and(
            eq(savedPaymentMethods.customerId, customerId),
            ne(savedPaymentMethods.id, method.id),
          ),
        );
      await tx
        .update(savedPaymentMethods)
        .set({
          autopayEnabled: true,
          autopayAuthorizedAt: new Date(),
          autopayAuthorizedByPortalUserId: portalUserId,
          autopayTermsVersion: AUTOPAY_TERMS_VERSION,
        })
        .where(eq(savedPaymentMethods.id, method.id));
      await audit(tx, request, {
        action: 'autopay.enabled',
        entityType: 'customer',
        entityId: customerId,
        metadata: { paymentMethodId: method.id, termsVersion: AUTOPAY_TERMS_VERSION },
      });
    } else {
      await tx
        .update(savedPaymentMethods)
        .set({ autopayEnabled: false })
        .where(eq(savedPaymentMethods.id, method.id));
      await audit(tx, request, {
        action: 'autopay.disabled',
        entityType: 'customer',
        entityId: customerId,
        metadata: { paymentMethodId: method.id },
      });
    }
  });
  return listSavedMethods(db, customerId);
}

/** The customer's method for autopay, if autopay is on. */
export async function autopayMethodFor(
  db: DbOrTx,
  customerId: string,
  preferredId: string | null,
): Promise<SavedMethodRow | null> {
  const rows = await db
    .select()
    .from(savedPaymentMethods)
    .where(
      and(
        eq(savedPaymentMethods.customerId, customerId),
        eq(savedPaymentMethods.autopayEnabled, true),
        isNull(savedPaymentMethods.detachedAt),
      ),
    );
  return rows.find((r) => r.id === preferredId) ?? rows[0] ?? null;
}

/** Whether a customer exists (team routes answer 404 for unknown customers). */
export async function assertCustomerExists(db: DbOrTx, customerId: string): Promise<void> {
  const [row] = await db
    .select({ id: customers.id })
    .from(customers)
    .where(eq(customers.id, customerId));
  if (!row) throw notFound('Customer');
}
