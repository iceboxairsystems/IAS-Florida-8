import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { customers, invoices, payments, savedPaymentMethods, stripeEvents } from '../../db/schema';
import { setStripeForTests, type Stripe } from '../../lib/stripe';
import { notify } from '../notifications/service';
import type * as NotificationsService from '../notifications/service';
import { FakeStripe, signedWebhook } from './testing/fake-stripe';
import { createInvoice, deliverWebhook, saveMethod, STRIPE_TEST_ENV } from './testing/fixtures';

vi.mock('../notifications/service', async (importOriginal) => {
  const actual = await importOriginal<typeof NotificationsService>();
  return { ...actual, notify: vi.fn(actual.notify) };
});

const fake = new FakeStripe();
let t: TestContext;

beforeAll(async () => {
  t = await setupTestApp(STRIPE_TEST_ENV);
  setStripeForTests(fake.asStripe());
});
beforeEach(async () => {
  await t.reset();
  fake.reset();
  vi.mocked(notify).mockClear();
});
afterAll(async () => {
  setStripeForTests(null);
  await t.close();
});

const notifiedKeys = () => vi.mocked(notify).mock.calls.map((c) => c[1].key);

async function invoiceState(id: string) {
  const [row] = await t.db.select().from(invoices).where(eq(invoices.id, id));
  return { status: row!.status, amountPaidCents: row!.amountPaidCents };
}

/** An invoice with a portal PaymentIntent opened for it (as the app would). */
async function openIntent(totalCents = 30000) {
  const customer = await t.customer();
  const portal = await t.portalUser(customer.id);
  const invoice = await createInvoice(t.db, { customerId: customer.id, totalCents });
  const res = await t.app.inject({
    method: 'POST',
    url: `/api/v1/portal/invoices/${invoice.id}/payment-intent`,
    headers: portal.headers,
  });
  const paymentId = res.json().paymentId as string;
  const piId = (res.json().clientSecret as string).split('_secret_')[0]!;
  return { customer, invoice, paymentId, piId };
}

async function payment(id: string) {
  const [row] = await t.db.select().from(payments).where(eq(payments.id, id));
  return row!;
}

describe('POST /webhooks/stripe signature', () => {
  it('accepts a correctly signed event', async () => {
    const res = await deliverWebhook(
      t.app,
      fake.event('customer.created', { id: 'cus_1', object: 'customer' }),
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ received: true, outcome: 'ignored' });
  });

  it('accepts the charset parameter Stripe sends with the content type', async () => {
    const { payload, headers } = signedWebhook(
      fake.event('customer.created', { id: 'cus_1' }),
      STRIPE_TEST_ENV.STRIPE_WEBHOOK_SECRET,
    );
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/stripe',
      headers: { ...headers, 'content-type': 'application/json; charset=utf-8' },
      payload,
    });
    expect(res.statusCode).toBe(200);
  });

  it('rejects a wrong secret, a tampered body and a missing signature', async () => {
    const event = fake.event('customer.created', { id: 'cus_1', object: 'customer' });
    expect((await deliverWebhook(t.app, event, 'whsec_wrong')).statusCode).toBe(400);

    const { payload, headers } = signedWebhook(event, STRIPE_TEST_ENV.STRIPE_WEBHOOK_SECRET);
    const tampered = payload.replace('cus_1', 'cus_2');
    expect(
      (
        await t.app.inject({
          method: 'POST',
          url: '/api/v1/webhooks/stripe',
          headers,
          payload: tampered,
        })
      ).statusCode,
    ).toBe(400);

    const unsigned = await t.app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/stripe',
      headers: { 'content-type': 'application/json' },
      payload,
    });
    expect(unsigned.statusCode).toBe(400);
    expect(await t.db.select().from(stripeEvents)).toHaveLength(0);
  });
});

describe('payment_intent events', () => {
  it('records a successful payment, recalculates the invoice and sends the receipt', async () => {
    const { invoice, paymentId, piId } = await openIntent(30000);
    const pm = fake.addPaymentMethod('card', { brand: 'mastercard', last4: '4444' });
    const pi = fake.setIntent(piId, { status: 'succeeded', payment_method: pm.id });
    const res = await deliverWebhook(t.app, fake.event('payment_intent.succeeded', pi));
    expect(res.statusCode).toBe(200);
    expect(res.json().outcome).toBe('processed');
    expect(await payment(paymentId)).toMatchObject({
      status: 'succeeded',
      method: 'card',
      methodBrand: 'mastercard',
      methodLast4: '4444',
      amountCents: 30000,
    });
    expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', amountPaidCents: 30000 });
    expect(notifiedKeys()).toEqual(['payment_receipt']);
    const vars = vi.mocked(notify).mock.calls[0]![1].vars;
    expect(vars).toMatchObject({
      amount: '$300.00',
      invoiceNumber: `INV-${invoice.number}`,
      paymentMethod: 'Mastercard ending in 4444',
    });
  });

  it('processes a duplicate delivery only once', async () => {
    const { paymentId, piId } = await openIntent();
    const pi = fake.setIntent(piId, { status: 'succeeded' });
    const event = fake.event('payment_intent.succeeded', pi);
    expect((await deliverWebhook(t.app, event)).json().outcome).toBe('processed');
    const again = await deliverWebhook(t.app, event);
    expect(again.statusCode).toBe(200);
    expect(again.json().outcome).toBe('duplicate');
    expect(notifiedKeys()).toEqual(['payment_receipt']);
    expect((await payment(paymentId)).status).toBe('succeeded');
    const [stored] = await t.db.select().from(stripeEvents).where(eq(stripeEvents.id, event.id));
    expect(stored!.processedAt).toBeInstanceOf(Date);
  });

  it('tracks a bank payment that clears and one that bounces later', async () => {
    const first = await openIntent(12000);
    const bank = fake.addPaymentMethod('us_bank_account');
    const processing = fake.setIntent(first.piId, {
      status: 'processing',
      payment_method: bank.id,
    });
    await deliverWebhook(t.app, fake.event('payment_intent.processing', processing));
    expect(await payment(first.paymentId)).toMatchObject({
      status: 'processing',
      method: 'us_bank_account',
      methodLast4: '6789',
    });
    expect(await invoiceState(first.invoice.id)).toEqual({ status: 'open', amountPaidCents: 0 });
    const cleared = fake.setIntent(first.piId, { status: 'succeeded' });
    await deliverWebhook(t.app, fake.event('payment_intent.succeeded', cleared));
    expect((await payment(first.paymentId)).status).toBe('succeeded');

    vi.mocked(notify).mockClear();
    const second = await openIntent(9000);
    fake.setIntent(second.piId, { status: 'processing', payment_method: bank.id });
    await deliverWebhook(t.app, fake.event('payment_intent.processing', fake.intent(second.piId)));
    const bounced = fake.setIntent(second.piId, {
      status: 'requires_payment_method',
      last_payment_error: {
        type: 'card_error',
        message: 'The account has insufficient funds',
      } as Stripe.PaymentIntent.LastPaymentError,
    });
    await deliverWebhook(t.app, fake.event('payment_intent.payment_failed', bounced));
    expect(await payment(second.paymentId)).toMatchObject({
      status: 'failed',
      failureMessage: 'The account has insufficient funds',
    });
    expect(notifiedKeys()).toEqual(['payment_failed']);
  });

  it('does not message the customer for a decline they just saw on screen', async () => {
    const { paymentId, piId } = await openIntent();
    const declined = fake.setIntent(piId, {
      last_payment_error: {
        type: 'card_error',
        message: 'Your card was declined.',
      } as Stripe.PaymentIntent.LastPaymentError,
    });
    await deliverWebhook(t.app, fake.event('payment_intent.payment_failed', declined));
    expect(await payment(paymentId)).toMatchObject({
      status: 'failed',
      failureMessage: 'Your card was declined.',
    });
    expect(notifiedKeys()).toEqual([]);
  });

  it('never lets an older event undo a completed payment', async () => {
    const { paymentId, piId } = await openIntent();
    const processing = fake.setIntent(piId, { status: 'processing' });
    const succeeded = fake.setIntent(piId, { status: 'succeeded' });
    await deliverWebhook(t.app, fake.event('payment_intent.succeeded', succeeded));
    await deliverWebhook(t.app, fake.event('payment_intent.processing', processing));
    expect((await payment(paymentId)).status).toBe('succeeded');
  });

  it('marks canceled intents and ignores intents we did not create', async () => {
    const { paymentId, piId } = await openIntent();
    const canceled = fake.setIntent(piId, { status: 'canceled' });
    await deliverWebhook(t.app, fake.event('payment_intent.canceled', canceled));
    expect((await payment(paymentId)).status).toBe('canceled');

    const foreign = { ...fake.intent(piId), id: 'pi_foreign', metadata: {}, status: 'succeeded' };
    const res = await deliverWebhook(t.app, fake.event('payment_intent.succeeded', foreign));
    expect(res.statusCode).toBe(200);
    expect(
      await t.db.select().from(payments).where(eq(payments.stripePaymentIntentId, 'pi_foreign')),
    ).toHaveLength(0);
  });

  it('rebuilds a missing payment row from the intent metadata', async () => {
    const customer = await t.customer();
    const invoice = await createInvoice(t.db, { customerId: customer.id, totalCents: 7000 });
    const pi = {
      ...fake.intent((await openIntent()).piId),
      id: 'pi_lost_row',
      amount: 7000,
      amount_received: 7000,
      status: 'succeeded',
      metadata: { invoiceId: invoice.id, customerId: customer.id, channel: 'team' },
    };
    await deliverWebhook(t.app, fake.event('payment_intent.succeeded', pi));
    const [row] = await t.db
      .select()
      .from(payments)
      .where(eq(payments.stripePaymentIntentId, 'pi_lost_row'));
    expect(row).toMatchObject({
      status: 'succeeded',
      amountCents: 7000,
      channel: 'team',
      invoiceId: invoice.id,
    });

    const wrongCustomer = {
      ...pi,
      id: 'pi_wrong',
      metadata: { invoiceId: invoice.id, customerId: (await t.customer()).id },
    };
    await deliverWebhook(t.app, fake.event('payment_intent.succeeded', wrongCustomer));
    expect(
      await t.db.select().from(payments).where(eq(payments.stripePaymentIntentId, 'pi_wrong')),
    ).toHaveLength(0);
  });
});

describe('charge.refunded', () => {
  it('records partial and full refunds and reopens the invoice', async () => {
    const { invoice, paymentId, piId } = await openIntent(20000);
    await deliverWebhook(
      t.app,
      fake.event('payment_intent.succeeded', fake.setIntent(piId, { status: 'succeeded' })),
    );
    const charge = {
      id: 'ch_1',
      object: 'charge',
      payment_intent: piId,
      amount: 20000,
      amount_refunded: 5000,
    };
    await deliverWebhook(t.app, fake.event('charge.refunded', charge));
    expect(await payment(paymentId)).toMatchObject({ status: 'succeeded', refundedCents: 5000 });
    expect(await invoiceState(invoice.id)).toEqual({
      status: 'partially_paid',
      amountPaidCents: 15000,
    });

    await deliverWebhook(
      t.app,
      fake.event('charge.refunded', { ...charge, amount_refunded: 20000 }),
    );
    expect(await payment(paymentId)).toMatchObject({ status: 'refunded', refundedCents: 20000 });
    expect(await invoiceState(invoice.id)).toEqual({ status: 'open', amountPaidCents: 0 });
  });
});

describe('saved payment method events', () => {
  async function stripeCustomer() {
    const customer = await t.customer();
    await t.db
      .update(customers)
      .set({ stripeCustomerId: `cus_for_${customer.id.slice(0, 8)}` })
      .where(eq(customers.id, customer.id));
    return { ...customer, stripeCustomerId: `cus_for_${customer.id.slice(0, 8)}` };
  }

  it('saves the card from setup_intent.succeeded (brand, last 4 and expiry only)', async () => {
    const customer = await stripeCustomer();
    const pm = fake.addPaymentMethod('card', { brand: 'amex', last4: '0005' });
    const si = {
      id: 'seti_1',
      object: 'setup_intent',
      status: 'succeeded',
      customer: customer.stripeCustomerId,
      payment_method: pm.id,
      metadata: { customerId: customer.id },
    };
    await deliverWebhook(t.app, fake.event('setup_intent.succeeded', si));
    const rows = await t.db
      .select()
      .from(savedPaymentMethods)
      .where(eq(savedPaymentMethods.customerId, customer.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: 'card',
      brand: 'amex',
      last4: '0005',
      expMonth: 12,
      expYear: 2030,
      isDefault: true,
    });

    const other = await t.customer();
    const mismatched = {
      ...si,
      id: 'seti_2',
      payment_method: fake.addPaymentMethod('card').id,
      metadata: { customerId: other.id },
    };
    await deliverWebhook(t.app, fake.event('setup_intent.succeeded', mismatched));
    expect(await t.db.select().from(savedPaymentMethods)).toHaveLength(1);
  });

  it('turns autopay off when the method is detached in Stripe', async () => {
    const customer = await t.customer();
    const method = await saveMethod(t.db, fake, customer.id, { autopay: true });
    await deliverWebhook(
      t.app,
      fake.event('payment_method.detached', {
        id: method.stripePaymentMethodId,
        object: 'payment_method',
      }),
    );
    const [row] = await t.db
      .select()
      .from(savedPaymentMethods)
      .where(eq(savedPaymentMethods.id, method.id));
    expect(row!.detachedAt).toBeInstanceOf(Date);
    expect(row!.autopayEnabled).toBe(false);
  });
});

describe('failures', () => {
  it('answers 500 and keeps the error so Stripe retries, then succeeds on retry', async () => {
    const customer = await t.customer();
    await t.db
      .update(customers)
      .set({ stripeCustomerId: 'cus_retry' })
      .where(eq(customers.id, customer.id));
    const pm = fake.addPaymentMethod('card');
    const event = fake.event('setup_intent.succeeded', {
      id: 'seti_retry',
      object: 'setup_intent',
      status: 'succeeded',
      customer: 'cus_retry',
      payment_method: pm.id,
      metadata: {},
    });
    fake.failNext.set('paymentMethods.retrieve', new Error('Stripe is down'));
    const res = await deliverWebhook(t.app, event);
    expect(res.statusCode).toBe(500);
    const [failed] = await t.db.select().from(stripeEvents).where(eq(stripeEvents.id, event.id));
    expect(failed).toMatchObject({ processedAt: null, error: 'Stripe is down' });

    const retry = await deliverWebhook(t.app, event);
    expect(retry.statusCode).toBe(200);
    const [done] = await t.db.select().from(stripeEvents).where(eq(stripeEvents.id, event.id));
    expect(done!.processedAt).toBeInstanceOf(Date);
    expect(done!.error).toBeNull();
    expect(await t.db.select().from(savedPaymentMethods)).toHaveLength(1);
  });
});
