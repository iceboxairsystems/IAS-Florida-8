import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { autopayAttempts, invoices, payments } from '../../db/schema';
import { Stripe, setStripeForTests } from '../../lib/stripe';
import { notify } from '../notifications/service';
import type * as NotificationsService from '../notifications/service';
import { AUTOPAY_FIRST_ATTEMPT_DELAY_MS } from './autopay';
import { onInvoiceIssued, processAutopayQueue } from './service';
import { FakeStripe } from './testing/fake-stripe';
import { createInvoice, deliverWebhook, saveMethod, STRIPE_TEST_ENV } from './testing/fixtures';

vi.mock('../notifications/service', async (importOriginal) => {
  const actual = await importOriginal<typeof NotificationsService>();
  return { ...actual, notify: vi.fn(actual.notify) };
});

const DAY_MS = 24 * 60 * 60 * 1000;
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

async function attemptFor(invoiceId: string) {
  const [row] = await t.db
    .select()
    .from(autopayAttempts)
    .where(eq(autopayAttempts.invoiceId, invoiceId));
  return row;
}

async function makeDue(invoiceId: string) {
  await t.db
    .update(autopayAttempts)
    .set({ nextAttemptAt: new Date(Date.now() - 1000) })
    .where(eq(autopayAttempts.invoiceId, invoiceId));
}

async function invoiceState(id: string) {
  const [row] = await t.db.select().from(invoices).where(eq(invoices.id, id));
  return { status: row!.status, amountPaidCents: row!.amountPaidCents };
}

/** A customer with autopay on and an issued invoice queued for autopay, due now. */
async function queued(options: { type?: 'card' | 'us_bank_account'; totalCents?: number } = {}) {
  const customer = await t.customer();
  const method = await saveMethod(t.db, fake, customer.id, {
    autopay: true,
    type: options.type ?? 'card',
  });
  const invoice = await createInvoice(t.db, {
    customerId: customer.id,
    totalCents: options.totalCents ?? 15000,
  });
  await onInvoiceIssued(t.db, invoice.id);
  await makeDue(invoice.id);
  return { customer, method, invoice };
}

describe('onInvoiceIssued', () => {
  it('queues the charge (no Stripe call) a little after the invoice is issued', async () => {
    const customer = await t.customer();
    const method = await saveMethod(t.db, fake, customer.id, { autopay: true });
    const invoice = await createInvoice(t.db, { customerId: customer.id });
    const before = Date.now();
    await t.db.transaction((tx) => onInvoiceIssued(tx, invoice.id));
    await onInvoiceIssued(t.db, invoice.id);
    const rows = await t.db.select().from(autopayAttempts);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: 'queued',
      savedPaymentMethodId: method.id,
      attempts: 0,
    });
    expect(rows[0]!.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(
      before + AUTOPAY_FIRST_ATTEMPT_DELAY_MS - 1000,
    );
    expect(fake.calls).toHaveLength(0);
  });

  it('does nothing without autopay, for drafts or for unknown invoices', async () => {
    const customer = await t.customer();
    await saveMethod(t.db, fake, customer.id, { autopay: false });
    const open = await createInvoice(t.db, { customerId: customer.id });
    const autopayCustomer = await t.customer();
    await saveMethod(t.db, fake, autopayCustomer.id, { autopay: true });
    const draft = await createInvoice(t.db, { customerId: autopayCustomer.id, status: 'draft' });
    await onInvoiceIssued(t.db, open.id);
    await onInvoiceIssued(t.db, draft.id);
    await onInvoiceIssued(t.db, crypto.randomUUID());
    expect(await t.db.select().from(autopayAttempts)).toHaveLength(0);
  });
});

describe('processAutopayQueue', () => {
  it('charges the saved card off-session for the balance and sends the receipt', async () => {
    const { customer, method, invoice } = await queued({ totalCents: 15000 });
    await t.db.insert(payments).values({
      invoiceId: invoice.id,
      customerId: customer.id,
      method: 'cash',
      channel: 'offline',
      status: 'succeeded',
      amountCents: 5000,
    });
    expect(await processAutopayQueue(t.app.deps)).toBe(1);

    const [call] = fake.callsTo('paymentIntents.create');
    expect(call!.params).toMatchObject({
      amount: 10000,
      off_session: true,
      confirm: true,
      payment_method: method.stripePaymentMethodId,
      payment_method_types: ['card'],
    });
    const attempt = await attemptFor(invoice.id);
    expect(attempt).toMatchObject({ status: 'succeeded', attempts: 1, inFlightKey: null });
    expect(call!.idempotencyKey).toBe(`ias-autopay-${attempt!.id}-1`);
    expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', amountPaidCents: 15000 });
    const [charged] = await t.db.select().from(payments).where(eq(payments.channel, 'autopay'));
    expect(charged).toMatchObject({ status: 'succeeded', amountCents: 10000, methodLast4: '4242' });
    expect(notifiedKeys()).toEqual(['payment_receipt']);

    expect(await processAutopayQueue(t.app.deps)).toBe(0);
  });

  it('waits until the attempt is due', async () => {
    const customer = await t.customer();
    await saveMethod(t.db, fake, customer.id, { autopay: true });
    const invoice = await createInvoice(t.db, { customerId: customer.id });
    await onInvoiceIssued(t.db, invoice.id);
    expect(await processAutopayQueue(t.app.deps)).toBe(0);
    expect(fake.callsTo('paymentIntents.create')).toHaveLength(0);
  });

  it('retries after 1, 3 and 5 days, then tells the customer it failed', async () => {
    const { invoice } = await queued();
    const delays: number[] = [];
    for (let i = 1; i <= 3; i++) {
      fake.declineNext = { code: 'card_declined', message: 'Your card was declined.' };
      const before = Date.now();
      await processAutopayQueue(t.app.deps);
      const attempt = await attemptFor(invoice.id);
      expect(attempt).toMatchObject({
        status: 'queued',
        attempts: i,
        lastError: 'Your card was declined.',
      });
      delays.push(Math.round((attempt!.nextAttemptAt.getTime() - before) / DAY_MS));
      await makeDue(invoice.id);
    }
    expect(delays).toEqual([1, 3, 5]);
    expect(notifiedKeys()).toEqual([]);

    fake.declineNext = { code: 'card_declined', message: 'Your card was declined.' };
    await processAutopayQueue(t.app.deps);
    expect(await attemptFor(invoice.id)).toMatchObject({ status: 'failed', attempts: 4 });
    expect(notifiedKeys()).toEqual(['payment_failed']);
    const keys = fake.callsTo('paymentIntents.create').map((c) => c.idempotencyKey);
    expect(new Set(keys).size).toBe(4);
    const failed = await t.db.select().from(payments).where(eq(payments.channel, 'autopay'));
    expect(failed.every((p) => p.status === 'failed')).toBe(true);
    expect(await invoiceState(invoice.id)).toEqual({ status: 'open', amountPaidCents: 0 });
  });

  it('skips invoices already paid another way and customers who turned autopay off', async () => {
    const paid = await queued();
    await t.db.insert(payments).values({
      invoiceId: paid.invoice.id,
      customerId: paid.customer.id,
      method: 'check',
      channel: 'offline',
      status: 'succeeded',
      amountCents: 15000,
    });
    const off = await queued();
    await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/customers/${off.customer.id}/autopay`,
      headers: (await t.staff('owner')).headers,
      payload: { paymentMethodId: off.method.id, enabled: false },
    });
    await processAutopayQueue(t.app.deps);
    expect(await attemptFor(paid.invoice.id)).toMatchObject({
      status: 'skipped',
      lastError: 'Already paid',
    });
    expect(await attemptFor(off.invoice.id)).toMatchObject({
      status: 'skipped',
      lastError: 'Autopay was turned off',
    });
    expect(fake.callsTo('paymentIntents.create')).toHaveLength(0);
  });

  it('cancels a payment screen left open in the app before charging', async () => {
    const { customer, invoice } = await queued();
    const portal = await t.portalUser(customer.id);
    const open = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/invoices/${invoice.id}/payment-intent`,
      headers: portal.headers,
    });
    await processAutopayQueue(t.app.deps);
    const openId = (open.json().clientSecret as string).split('_secret_')[0]!;
    expect(fake.intent(openId).status).toBe('canceled');
    expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', amountPaidCents: 15000 });
  });

  it('follows a bank debit until it clears (or bounces and is retried)', async () => {
    const clears = await queued({ type: 'us_bank_account' });
    await processAutopayQueue(t.app.deps);
    expect(await attemptFor(clears.invoice.id)).toMatchObject({ status: 'awaiting_payment' });
    const pi = fake.lastIntent();
    await deliverWebhook(
      t.app,
      fake.event('payment_intent.succeeded', fake.setIntent(pi.id, { status: 'succeeded' })),
    );
    expect(await attemptFor(clears.invoice.id)).toMatchObject({ status: 'succeeded' });
    expect(await invoiceState(clears.invoice.id)).toEqual({
      status: 'paid',
      amountPaidCents: 15000,
    });

    const bounces = await queued({ type: 'us_bank_account' });
    await processAutopayQueue(t.app.deps);
    const bounced = fake.setIntent(fake.lastIntent().id, {
      status: 'requires_payment_method',
      last_payment_error: {
        type: 'card_error',
        message: 'Insufficient funds',
      } as Stripe.PaymentIntent.LastPaymentError,
    });
    vi.mocked(notify).mockClear();
    await deliverWebhook(t.app, fake.event('payment_intent.payment_failed', bounced));
    const attempt = await attemptFor(bounces.invoice.id);
    expect(attempt).toMatchObject({
      status: 'queued',
      attempts: 1,
      lastError: 'Insufficient funds',
    });
    expect(notifiedKeys()).toEqual([]);
  });

  it('retries with the same idempotency key when Stripe is unreachable', async () => {
    const { invoice } = await queued();
    fake.failNext.set(
      'paymentIntents.create',
      new Stripe.errors.StripeConnectionError({ type: 'api_error', message: 'connection reset' }),
    );
    await processAutopayQueue(t.app.deps);
    const waiting = await attemptFor(invoice.id);
    expect(waiting).toMatchObject({ status: 'queued', attempts: 1 });
    expect(waiting!.inFlightKey).toBeTruthy();
    await makeDue(invoice.id);
    await processAutopayQueue(t.app.deps);
    const keys = fake.callsTo('paymentIntents.create').map((c) => c.idempotencyKey);
    expect(keys).toEqual([waiting!.inFlightKey, waiting!.inFlightKey]);
    expect(await attemptFor(invoice.id)).toMatchObject({ status: 'succeeded', attempts: 1 });
  });

  it('does nothing when Stripe is not configured', async () => {
    const bare = await setupTestApp();
    try {
      expect(await processAutopayQueue(bare.app.deps)).toBe(0);
    } finally {
      await bare.close();
    }
  });
});
