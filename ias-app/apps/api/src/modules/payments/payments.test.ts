import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { auditLog, invoices, payments } from '../../db/schema';
import { setStripeForTests } from '../../lib/stripe';
import { notify } from '../notifications/service';
import type * as NotificationsService from '../notifications/service';
import { FakeStripe } from './testing/fake-stripe';
import { createInvoice, createJob, saveMethod, STRIPE_TEST_ENV } from './testing/fixtures';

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

/** The invoices module recalculates amountPaidCents/status after every payment change. */
async function invoiceState(id: string) {
  const [row] = await t.db.select().from(invoices).where(eq(invoices.id, id));
  return { status: row!.status, amountPaidCents: row!.amountPaidCents };
}

async function customerWithInvoice(totalCents = 25000) {
  const customer = await t.customer();
  const portal = await t.portalUser(customer.id);
  const invoice = await createInvoice(t.db, {
    customerId: customer.id,
    propertyId: customer.propertyId,
    totalCents,
  });
  return { customer, portal, invoice };
}

describe('POST /portal/invoices/:id/payment-intent', () => {
  it('charges exactly the balance stored in the database, with card and bank account', async () => {
    const { customer, portal, invoice } = await customerWithInvoice(25000);
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/invoices/${invoice.id}/payment-intent`,
      headers: portal.headers,
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      amountCents: 25000,
      currency: 'usd',
      publishableKey: 'pk_test_fake',
    });
    expect(body.clientSecret).toMatch(/_secret_/);
    expect(body.paymentMethodTypes).toEqual(['card', 'us_bank_account']);

    const [created] = fake.callsTo('paymentIntents.create');
    const params = created!.params as Record<string, unknown>;
    expect(params.amount).toBe(25000);
    expect(params.metadata).toMatchObject({
      invoiceId: invoice.id,
      customerId: customer.id,
      channel: 'portal',
    });
    expect(created!.idempotencyKey).toBeTruthy();
    expect(fake.callsTo('customers.create')[0]!.idempotencyKey).toBe(`ias-customer-${customer.id}`);

    const [row] = await t.db.select().from(payments).where(eq(payments.id, body.paymentId));
    expect(row).toMatchObject({
      status: 'pending',
      amountCents: 25000,
      invoiceId: invoice.id,
      channel: 'portal',
      paidByPortalUserId: portal.id,
    });
  });

  it('rejects any amount sent by the client', async () => {
    const { portal, invoice } = await customerWithInvoice(25000);
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/invoices/${invoice.id}/payment-intent`,
      headers: portal.headers,
      payload: { amountCents: 1 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
    expect(fake.callsTo('paymentIntents.create')).toHaveLength(0);
  });

  it('charges only what is left after earlier payments', async () => {
    const { customer, portal, invoice } = await customerWithInvoice(25000);
    await t.db.insert(payments).values({
      invoiceId: invoice.id,
      customerId: customer.id,
      method: 'cash',
      channel: 'offline',
      status: 'succeeded',
      amountCents: 10000,
    });
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/invoices/${invoice.id}/payment-intent`,
      headers: portal.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().amountCents).toBe(15000);
  });

  it('reuses the open intent instead of creating a duplicate', async () => {
    const { portal, invoice } = await customerWithInvoice();
    const url = `/api/v1/portal/invoices/${invoice.id}/payment-intent`;
    const first = await t.app.inject({ method: 'POST', url, headers: portal.headers });
    const second = await t.app.inject({ method: 'POST', url, headers: portal.headers });
    expect(second.statusCode).toBe(200);
    expect(second.json().clientSecret).toBe(first.json().clientSecret);
    expect(second.json().paymentId).toBe(first.json().paymentId);
    expect(fake.callsTo('paymentIntents.create')).toHaveLength(1);
    expect(await t.db.select().from(payments)).toHaveLength(1);
  });

  it('cancels an intent made for an old balance and creates a new one', async () => {
    const { customer, portal, invoice } = await customerWithInvoice(25000);
    const url = `/api/v1/portal/invoices/${invoice.id}/payment-intent`;
    const first = await t.app.inject({ method: 'POST', url, headers: portal.headers });
    await t.db.insert(payments).values({
      invoiceId: invoice.id,
      customerId: customer.id,
      method: 'check',
      channel: 'offline',
      status: 'succeeded',
      amountCents: 5000,
    });
    const second = await t.app.inject({ method: 'POST', url, headers: portal.headers });
    expect(second.json().amountCents).toBe(20000);
    expect(second.json().paymentId).not.toBe(first.json().paymentId);
    const oldIntentId = (first.json().clientSecret as string).split('_secret_')[0]!;
    expect(fake.intent(oldIntentId).status).toBe('canceled');
    const [old] = await t.db.select().from(payments).where(eq(payments.id, first.json().paymentId));
    expect(old!.status).toBe('canceled');
  });

  it('records a payment that succeeded before its webhook arrived and refuses to charge again', async () => {
    const { portal, invoice } = await customerWithInvoice();
    const url = `/api/v1/portal/invoices/${invoice.id}/payment-intent`;
    const first = await t.app.inject({ method: 'POST', url, headers: portal.headers });
    const piId = (first.json().clientSecret as string).split('_secret_')[0]!;
    const pm = fake.addPaymentMethod('card');
    fake.setIntent(piId, { status: 'succeeded', payment_method: pm.id });
    const again = await t.app.inject({ method: 'POST', url, headers: portal.headers });
    expect(again.statusCode).toBe(409);
    const [row] = await t.db.select().from(payments).where(eq(payments.id, first.json().paymentId));
    expect(row).toMatchObject({ status: 'succeeded', methodLast4: '4242' });
    expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', amountPaidCents: 25000 });
    expect(notifiedKeys()).toContain('payment_receipt');
  });

  it('can prefill one of the customer’s saved methods', async () => {
    const { customer, portal, invoice } = await customerWithInvoice();
    const method = await saveMethod(t.db, fake, customer.id);
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/invoices/${invoice.id}/payment-intent`,
      headers: portal.headers,
      payload: { savedPaymentMethodId: method.id },
    });
    expect(res.statusCode).toBe(200);
    expect(
      (fake.callsTo('paymentIntents.create')[0]!.params as { payment_method: string })
        .payment_method,
    ).toBe(method.stripePaymentMethodId);
  });

  it('answers 404 for another customer’s invoice, saved method or a draft', async () => {
    const { portal, invoice } = await customerWithInvoice();
    const other = await customerWithInvoice();
    const otherMethod = await saveMethod(t.db, fake, other.customer.id);
    const draft = await createInvoice(t.db, {
      customerId: (await t.customer()).id,
      status: 'draft',
    });

    const res1 = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/invoices/${other.invoice.id}/payment-intent`,
      headers: portal.headers,
    });
    expect(res1.statusCode).toBe(404);
    const res2 = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/invoices/${invoice.id}/payment-intent`,
      headers: portal.headers,
      payload: { savedPaymentMethodId: otherMethod.id },
    });
    expect(res2.statusCode).toBe(404);
    const res3 = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/invoices/${draft.id}/payment-intent`,
      headers: portal.headers,
    });
    expect(res3.statusCode).toBe(404);
  });

  it('refuses paid and voided invoices', async () => {
    const customer = await t.customer();
    const portal = await t.portalUser(customer.id);
    for (const status of ['paid', 'void'] as const) {
      const invoice = await createInvoice(t.db, { customerId: customer.id, status });
      const res = await t.app.inject({
        method: 'POST',
        url: `/api/v1/portal/invoices/${invoice.id}/payment-intent`,
        headers: portal.headers,
      });
      expect(res.statusCode).toBe(409);
    }
  });

  it('requires a signed-in customer', async () => {
    const { invoice } = await customerWithInvoice();
    const anon = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/invoices/${invoice.id}/payment-intent`,
    });
    expect(anon.statusCode).toBe(401);
    const owner = await t.staff('owner');
    const staff = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/invoices/${invoice.id}/payment-intent`,
      headers: owner.headers,
    });
    expect(staff.statusCode).toBe(401);
  });

  it('validates the invoice id', async () => {
    const { portal } = await customerWithInvoice();
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/invoices/nope/payment-intent',
      headers: portal.headers,
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('POST /team/invoices/:id/payment-intent', () => {
  it('lets the office collect by card for the current balance', async () => {
    const owner = await t.staff('owner');
    const { invoice } = await customerWithInvoice(18000);
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/invoices/${invoice.id}/payment-intent`,
      headers: owner.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ amountCents: 18000, paymentMethodTypes: ['card'] });
  });

  it('lets a technician collect only on invoices of their own jobs', async () => {
    const tech = await t.staff('technician');
    const otherTech = await t.staff('technician');
    const customer = await t.customer();
    const job = await createJob(t.db, {
      customerId: customer.id,
      propertyId: customer.propertyId,
      technicianId: tech.id,
    });
    const invoice = await createInvoice(t.db, {
      customerId: customer.id,
      jobId: job.id,
      totalCents: 9900,
    });
    const url = `/api/v1/team/invoices/${invoice.id}/payment-intent`;

    const mine = await t.app.inject({ method: 'POST', url, headers: tech.headers });
    expect(mine.statusCode).toBe(200);
    expect(mine.json().amountCents).toBe(9900);
    const notMine = await t.app.inject({ method: 'POST', url, headers: otherTech.headers });
    expect(notMine.statusCode).toBe(404);

    const noJob = await createInvoice(t.db, { customerId: customer.id });
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/invoices/${noJob.id}/payment-intent`,
      headers: tech.headers,
    });
    expect(res.statusCode).toBe(404);
  });

  it('keeps portal and on-site intents from both being payable', async () => {
    const owner = await t.staff('owner');
    const { portal, invoice } = await customerWithInvoice();
    const portalRes = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/invoices/${invoice.id}/payment-intent`,
      headers: portal.headers,
    });
    const teamRes = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/invoices/${invoice.id}/payment-intent`,
      headers: owner.headers,
    });
    expect(teamRes.statusCode).toBe(200);
    const portalIntent = (portalRes.json().clientSecret as string).split('_secret_')[0]!;
    expect(fake.intent(portalIntent).status).toBe('canceled');
  });

  it('rejects an amount, unauthenticated calls and unknown invoices', async () => {
    const owner = await t.staff('owner');
    const { invoice } = await customerWithInvoice();
    const url = `/api/v1/team/invoices/${invoice.id}/payment-intent`;
    expect(
      (
        await t.app.inject({
          method: 'POST',
          url,
          headers: owner.headers,
          payload: { amountCents: 100 },
        })
      ).statusCode,
    ).toBe(400);
    expect((await t.app.inject({ method: 'POST', url })).statusCode).toBe(401);
    const missing = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/invoices/${crypto.randomUUID()}/payment-intent`,
      headers: owner.headers,
    });
    expect(missing.statusCode).toBe(404);
  });
});

describe('POST /team/invoices/:id/payments/offline', () => {
  it('records cash, recalculates the invoice and sends a receipt', async () => {
    const dispatcher = await t.staff('dispatcher');
    const { invoice } = await customerWithInvoice(25000);
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/invoices/${invoice.id}/payments/offline`,
      headers: dispatcher.headers,
      payload: { method: 'cash', amountCents: 10000, reference: 'Paid to Carlos' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      method: 'cash',
      status: 'succeeded',
      amountCents: 10000,
      channel: 'offline',
    });
    expect(await invoiceState(invoice.id)).toEqual({
      status: 'partially_paid',
      amountPaidCents: 10000,
    });
    expect(notifiedKeys()).toEqual(['payment_receipt']);
    const audits = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'payment.recorded_offline'));
    expect(audits).toHaveLength(1);
  });

  it('never records more than the balance', async () => {
    const owner = await t.staff('owner');
    const { invoice } = await customerWithInvoice(25000);
    const url = `/api/v1/team/invoices/${invoice.id}/payments/offline`;
    const tooMuch = await t.app.inject({
      method: 'POST',
      url,
      headers: owner.headers,
      payload: { method: 'check', amountCents: 25001, reference: '1041' },
    });
    expect(tooMuch.statusCode).toBe(400);
    expect(tooMuch.json().error.fields.amountCents[0]).toContain('$250.00');
    const partial = await t.app.inject({
      method: 'POST',
      url,
      headers: owner.headers,
      payload: { method: 'check', amountCents: 20000, reference: '1042' },
    });
    expect(partial.statusCode).toBe(201);
    const over = await t.app.inject({
      method: 'POST',
      url,
      headers: owner.headers,
      payload: { method: 'cash', amountCents: 5001 },
    });
    expect(over.statusCode).toBe(400);
    expect(over.json().error.fields.amountCents[0]).toContain('$50.00');
    await t.app.inject({
      method: 'POST',
      url,
      headers: owner.headers,
      payload: { method: 'cash', amountCents: 5000 },
    });
    const paid = await t.app.inject({
      method: 'POST',
      url,
      headers: owner.headers,
      payload: { method: 'cash', amountCents: 1 },
    });
    expect(paid.statusCode).toBe(409);
    expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', amountPaidCents: 25000 });
  });

  it('cancels card intents created for the old balance', async () => {
    const owner = await t.staff('owner');
    const { portal, invoice } = await customerWithInvoice(25000);
    const intent = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/invoices/${invoice.id}/payment-intent`,
      headers: portal.headers,
    });
    await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/invoices/${invoice.id}/payments/offline`,
      headers: owner.headers,
      payload: { method: 'cash', amountCents: 5000 },
    });
    const piId = (intent.json().clientSecret as string).split('_secret_')[0]!;
    expect(fake.intent(piId).status).toBe('canceled');
  });

  it('lets technicians record cash only on their own jobs', async () => {
    const tech = await t.staff('technician');
    const otherTech = await t.staff('technician');
    const customer = await t.customer();
    const job = await createJob(t.db, {
      customerId: customer.id,
      propertyId: customer.propertyId,
      technicianId: tech.id,
    });
    const invoice = await createInvoice(t.db, { customerId: customer.id, jobId: job.id, totalCents: 9900 });
    const url = `/api/v1/team/invoices/${invoice.id}/payments/offline`;
    const payload = { method: 'cash', amountCents: 9900, reference: 'Cash on site' };
    const notMine = await t.app.inject({ method: 'POST', url, headers: otherTech.headers, payload });
    expect(notMine.statusCode).toBe(404);
    const mine = await t.app.inject({ method: 'POST', url, headers: tech.headers, payload });
    expect(mine.statusCode).toBeLessThan(300);
  });

  it('hides invoices of other jobs from technicians and validates input', async () => {
    const tech = await t.staff('technician');
    const owner = await t.staff('owner');
    const { invoice } = await customerWithInvoice();
    const url = `/api/v1/team/invoices/${invoice.id}/payments/offline`;
    expect(
      (
        await t.app.inject({
          method: 'POST',
          url,
          headers: tech.headers,
          payload: { method: 'cash', amountCents: 100 },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await t.app.inject({
          method: 'POST',
          url,
          headers: owner.headers,
          payload: { method: 'card', amountCents: 100 },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await t.app.inject({
          method: 'POST',
          url,
          headers: owner.headers,
          payload: { method: 'cash', amountCents: 0 },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await t.app.inject({ method: 'POST', url, payload: { method: 'cash', amountCents: 100 } }))
        .statusCode,
    ).toBe(401);
  });
});

describe('POST /team/payments/:id/refund', () => {
  async function succeededCardPayment(amountCents = 20000) {
    const { customer, invoice } = await customerWithInvoice(amountCents);
    const [row] = await t.db
      .insert(payments)
      .values({
        invoiceId: invoice.id,
        customerId: customer.id,
        method: 'card',
        channel: 'portal',
        status: 'succeeded',
        amountCents,
        stripePaymentIntentId: 'pi_paid_1',
      })
      .returning();
    return row!;
  }

  it('is owner-only', async () => {
    const payment = await succeededCardPayment();
    for (const role of ['dispatcher', 'technician'] as const) {
      const actor = await t.staff(role);
      const res = await t.app.inject({
        method: 'POST',
        url: `/api/v1/team/payments/${payment.id}/refund`,
        headers: actor.headers,
        payload: {},
      });
      expect(res.statusCode).toBe(403);
    }
    expect(fake.callsTo('refunds.create')).toHaveLength(0);
  });

  it('refunds card payments through Stripe (recorded when the webhook arrives)', async () => {
    const owner = await t.staff('owner');
    const payment = await succeededCardPayment(20000);
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/payments/${payment.id}/refund`,
      headers: owner.headers,
      payload: { amountCents: 5000, reason: 'Part returned' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().refund).toEqual({ amountCents: 5000, status: 'succeeded' });
    const [call] = fake.callsTo('refunds.create');
    expect(call!.params).toMatchObject({ payment_intent: 'pi_paid_1', amount: 5000 });
    expect(call!.idempotencyKey).toBe(`ias-refund-${payment.id}-0-5000`);
    const [row] = await t.db.select().from(payments).where(eq(payments.id, payment.id));
    expect(row!.refundedCents).toBe(0);
  });

  it('refuses more than what is left and non-completed payments', async () => {
    const owner = await t.staff('owner');
    const payment = await succeededCardPayment(20000);
    const tooMuch = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/payments/${payment.id}/refund`,
      headers: owner.headers,
      payload: { amountCents: 20001 },
    });
    expect(tooMuch.statusCode).toBe(400);
    await t.db.update(payments).set({ status: 'pending' }).where(eq(payments.id, payment.id));
    const pending = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/payments/${payment.id}/refund`,
      headers: owner.headers,
      payload: {},
    });
    expect(pending.statusCode).toBe(409);
    const missing = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/payments/${crypto.randomUUID()}/refund`,
      headers: owner.headers,
      payload: {},
    });
    expect(missing.statusCode).toBe(404);
  });

  it('records cash refunds at once and recalculates the invoice', async () => {
    const owner = await t.staff('owner');
    const { invoice } = await customerWithInvoice(8000);
    const paid = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/invoices/${invoice.id}/payments/offline`,
      headers: owner.headers,
      payload: { method: 'cash', amountCents: 8000 },
    });
    expect(await invoiceState(invoice.id)).toEqual({ status: 'paid', amountPaidCents: 8000 });
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/payments/${paid.json().id}/refund`,
      headers: owner.headers,
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().payment).toMatchObject({ status: 'refunded', refundedCents: 8000 });
    expect(await invoiceState(invoice.id)).toEqual({ status: 'open', amountPaidCents: 0 });
    expect(fake.callsTo('refunds.create')).toHaveLength(0);
  });
});

describe('payment lists', () => {
  it('shows customers only their own completed payments', async () => {
    const a = await customerWithInvoice();
    const b = await customerWithInvoice();
    await t.db.insert(payments).values([
      {
        invoiceId: a.invoice.id,
        customerId: a.customer.id,
        method: 'cash',
        channel: 'offline',
        status: 'succeeded',
        amountCents: 100,
      },
      {
        invoiceId: a.invoice.id,
        customerId: a.customer.id,
        method: 'card',
        channel: 'portal',
        status: 'pending',
        amountCents: 200,
      },
      {
        invoiceId: b.invoice.id,
        customerId: b.customer.id,
        method: 'cash',
        channel: 'offline',
        status: 'succeeded',
        amountCents: 300,
      },
    ]);
    const res = await t.app.inject({
      method: 'GET',
      url: '/api/v1/portal/payments',
      headers: a.portal.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().items.map((p: { amountCents: number }) => p.amountCents)).toEqual([100]);
    expect(res.json().items[0]).not.toHaveProperty('stripePaymentIntentId');
    expect(res.json().items[0].invoiceNumber).toBe(a.invoice.number);
  });

  it('pages through payments made within the same millisecond without skipping or repeating any', async () => {
    const owner = await t.staff('owner');
    const { customer, invoice } = await customerWithInvoice();
    // Three payments in the same millisecond (.123), a few microseconds apart: a cursor kept as a
    // JavaScript Date (milliseconds) skipped the last one.
    for (let i = 0; i < 3; i++) {
      await t.db.insert(payments).values({
        invoiceId: invoice.id,
        customerId: customer.id,
        method: 'cash',
        channel: 'offline',
        status: 'succeeded',
        amountCents: 100,
        createdAt: new Date('2026-12-16T15:00:00.123Z'),
      });
    }
    // The microseconds go in through SQL (a JavaScript Date has milliseconds only): +1, +2, +3 µs.
    await t.db.execute(sql`
      UPDATE payments SET created_at = created_at + make_interval(secs => numbered.n / 1000000.0)
      FROM (SELECT id AS rid, row_number() OVER (ORDER BY id) AS n FROM payments WHERE invoice_id = ${invoice.id}) numbered
      WHERE payments.id = numbered.rid`);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 3; page++) {
      const res = await t.app.inject({
        method: 'GET',
        url: `/api/v1/team/payments?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
        headers: owner.headers,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json<{ items: { id: string }[]; nextCursor: string | null }>();
      seen.push(...body.items.map((p) => p.id));
      cursor = body.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(3);
    const bad = await t.app.inject({ method: 'GET', url: '/api/v1/team/payments?limit=2&cursor=not-a-cursor', headers: owner.headers });
    expect(bad.statusCode).toBe(400);
  });

  it('paginates the office list and scopes technicians to their jobs', async () => {
    const owner = await t.staff('owner');
    const tech = await t.staff('technician');
    const { customer, invoice } = await customerWithInvoice();
    for (let i = 0; i < 3; i++) {
      await t.db.insert(payments).values({
        invoiceId: invoice.id,
        customerId: customer.id,
        method: 'cash',
        channel: 'offline',
        status: 'succeeded',
        amountCents: 100 + i,
      });
    }
    const page1 = await t.app.inject({
      method: 'GET',
      url: '/api/v1/team/payments?limit=2',
      headers: owner.headers,
    });
    expect(page1.json().items).toHaveLength(2);
    const page2 = await t.app.inject({
      method: 'GET',
      url: `/api/v1/team/payments?limit=2&cursor=${page1.json().nextCursor}`,
      headers: owner.headers,
    });
    expect(page2.json().items).toHaveLength(1);
    expect(page2.json().nextCursor).toBeNull();

    // A technician must say which invoice: nothing is "not found", the request is incomplete.
    expect(
      (await t.app.inject({ method: 'GET', url: '/api/v1/team/payments', headers: tech.headers }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: `/api/v1/team/payments?invoiceId=${invoice.id}`,
          headers: tech.headers,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: '/api/v1/team/payments?status=nope',
          headers: owner.headers,
        })
      ).statusCode,
    ).toBe(400);
  });
});

describe('when Stripe is not configured', () => {
  let bare: TestContext;
  beforeAll(async () => {
    bare = await setupTestApp();
  });
  afterAll(async () => bare.close());

  it('answers 503 for online payments but still records cash', async () => {
    const customer = await bare.customer();
    const portal = await bare.portalUser(customer.id);
    const owner = await bare.staff('owner');
    const invoice = await createInvoice(bare.db, { customerId: customer.id, totalCents: 5000 });

    const intent = await bare.app.inject({
      method: 'POST',
      url: `/api/v1/portal/invoices/${invoice.id}/payment-intent`,
      headers: portal.headers,
    });
    expect(intent.statusCode).toBe(503);
    expect(intent.json().error.code).toBe('service_unavailable');
    expect(intent.json().error.message).toMatch(/not available/);

    const setup = await bare.app.inject({
      method: 'POST',
      url: '/api/v1/portal/payment-methods/setup-intent',
      headers: portal.headers,
    });
    expect(setup.statusCode).toBe(503);

    const webhook = await bare.app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/stripe',
      headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=abc' },
      payload: '{}',
    });
    expect(webhook.statusCode).toBe(503);

    const cash = await bare.app.inject({
      method: 'POST',
      url: `/api/v1/team/invoices/${invoice.id}/payments/offline`,
      headers: owner.headers,
      payload: { method: 'cash', amountCents: 5000 },
    });
    expect(cash.statusCode).toBe(201);
    expect(fake.calls).toHaveLength(0);
  });
});
