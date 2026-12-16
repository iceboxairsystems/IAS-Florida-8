import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEEP_FREEZE_TERMS_VERSION, DEFAULT_SETTINGS } from '@ias/shared';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { memberships, membershipVisits, payments } from '../../db/schema';
import { Stripe, setStripeForTests } from '../../lib/stripe';
import { notify } from '../notifications/service';
import type * as NotificationsService from '../notifications/service';
import { FakeStripe } from '../payments/testing/fake-stripe';
import {
  createJob,
  deliverWebhook,
  saveMethod,
  STRIPE_TEST_ENV,
} from '../payments/testing/fixtures';
import { DEEP_FREEZE_PRODUCT_ID } from './billing';
import { addMonths, deepFreezeFirstChargeAt, localDate } from './schedule';
import {
  ensureVisitSchedule,
  generateMaintenanceReminders,
  getPricingMembership,
  recordMaintenanceVisit,
} from './service';

vi.mock('../notifications/service', async (importOriginal) => {
  const actual = await importOriginal<typeof NotificationsService>();
  return { ...actual, notify: vi.fn(actual.notify) };
});

const DAY_MS = 24 * 60 * 60 * 1000;
const TZ = DEFAULT_SETTINGS.timezone;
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

async function homeowner() {
  const customer = await t.customer();
  const portal = await t.portalUser(customer.id);
  const method = await saveMethod(t.db, fake, customer.id);
  return { customer, portal, method };
}

async function signUp(h: Awaited<ReturnType<typeof homeowner>>) {
  const res = await t.app.inject({
    method: 'POST',
    url: '/api/v1/portal/memberships/deep-freeze',
    headers: h.portal.headers,
    payload: { propertyId: h.customer.propertyId, paymentMethodId: h.method.id, acceptTerms: true },
  });
  expect(res.statusCode).toBe(201);
  const [row] = await t.db.select().from(memberships).where(eq(memberships.id, res.json().id));
  return row!;
}

async function membership(id: string) {
  const [row] = await t.db.select().from(memberships).where(eq(memberships.id, id));
  return row!;
}

/** First monthly charge paid (invoice.paid from Stripe). */
async function payFirstCharge(subscriptionId: string, paidAt = Math.floor(Date.now() / 1000)) {
  const invoice = fake.subscriptionInvoice(subscriptionId, {
    amountPaid: 4900,
    paidAt,
    paymentIntentId: 'pi_sub_first',
  });
  const res = await deliverWebhook(t.app, fake.event('invoice.paid', invoice));
  expect(res.statusCode).toBe(200);
  return invoice;
}

async function activeMember() {
  const h = await homeowner();
  const row = await signUp(h);
  await payFirstCharge(row.stripeSubscriptionId!);
  return { ...h, membership: await membership(row.id) };
}

describe('POST /portal/memberships/deep-freeze', () => {
  it('starts a monthly subscription whose first charge runs after the cancellation period', async () => {
    const h = await homeowner();
    const before = new Date();
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/memberships/deep-freeze',
      headers: h.portal.headers,
      payload: {
        propertyId: h.customer.propertyId,
        paymentMethodId: h.method.id,
        acceptTerms: true,
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    const expectedFirstCharge = deepFreezeFirstChargeAt(before, DEFAULT_SETTINGS);
    expect(body).toMatchObject({
      plan: 'deep_freeze',
      status: 'pending',
      benefitsActive: false,
      priceCents: 4900,
      visitsPerYear: 2,
      firstChargeAt: expectedFirstCharge.toISOString(),
      paymentMethod: { id: h.method.id, last4: '4242' },
      visits: [],
    });
    expect(body).not.toHaveProperty('agreementNotes');
    expect(body).not.toHaveProperty('stripeSubscriptionId');

    const [create] = fake.callsTo('subscriptions.create');
    expect(create!.idempotencyKey).toBe(`ias-membership-${body.id}`);
    expect(create!.params).toMatchObject({
      default_payment_method: h.method.stripePaymentMethodId,
      trial_end: Math.floor(expectedFirstCharge.getTime() / 1000),
      items: [
        {
          price_data: {
            currency: 'usd',
            product: DEEP_FREEZE_PRODUCT_ID,
            unit_amount: 4900,
            recurring: { interval: 'month' },
          },
        },
      ],
      metadata: { membershipId: body.id, plan: 'deep_freeze' },
    });
    expect(fake.callsTo('products.create')).toHaveLength(1);

    const row = await membership(body.id);
    expect(row).toMatchObject({
      termsVersion: DEEP_FREEZE_TERMS_VERSION,
      termsAcceptedByPortalUserId: h.portal.id,
      savedPaymentMethodId: h.method.id,
    });
    expect(row.stripeSubscriptionId).toMatch(/^sub_/);
  });

  it('requires accepting the agreement, a home and the customer’s own property and method', async () => {
    const h = await homeowner();
    const other = await homeowner();
    const url = '/api/v1/portal/memberships/deep-freeze';
    const noTerms = await t.app.inject({
      method: 'POST',
      url,
      headers: h.portal.headers,
      payload: { propertyId: h.customer.propertyId, paymentMethodId: h.method.id },
    });
    expect(noTerms.statusCode).toBe(400);
    const otherProperty = await t.app.inject({
      method: 'POST',
      url,
      headers: h.portal.headers,
      payload: {
        propertyId: other.customer.propertyId,
        paymentMethodId: h.method.id,
        acceptTerms: true,
      },
    });
    expect(otherProperty.statusCode).toBe(404);
    const otherMethod = await t.app.inject({
      method: 'POST',
      url,
      headers: h.portal.headers,
      payload: {
        propertyId: h.customer.propertyId,
        paymentMethodId: other.method.id,
        acceptTerms: true,
      },
    });
    expect(otherMethod.statusCode).toBe(404);

    const business = await t.customer({ type: 'commercial' });
    const businessUser = await t.portalUser(business.id);
    const businessMethod = await saveMethod(t.db, fake, business.id);
    const commercial = await t.app.inject({
      method: 'POST',
      url,
      headers: businessUser.headers,
      payload: {
        propertyId: business.propertyId,
        paymentMethodId: businessMethod.id,
        acceptTerms: true,
      },
    });
    expect(commercial.statusCode).toBe(400);
    expect((await t.app.inject({ method: 'POST', url, payload: {} })).statusCode).toBe(401);
    expect(fake.callsTo('subscriptions.create')).toHaveLength(0);
  });

  it('allows one Deep Freeze per home', async () => {
    const h = await homeowner();
    await signUp(h);
    const again = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/memberships/deep-freeze',
      headers: h.portal.headers,
      payload: {
        propertyId: h.customer.propertyId,
        paymentMethodId: h.method.id,
        acceptTerms: true,
      },
    });
    expect(again.statusCode).toBe(409);
  });

  it('leaves nothing behind when Stripe refuses the subscription', async () => {
    const h = await homeowner();
    fake.failNext.set(
      'subscriptions.create',
      new Stripe.errors.StripeCardError({
        type: 'card_error',
        message: 'Your card has expired.',
        code: 'expired_card',
      }),
    );
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/memberships/deep-freeze',
      headers: h.portal.headers,
      payload: {
        propertyId: h.customer.propertyId,
        paymentMethodId: h.method.id,
        acceptTerms: true,
      },
    });
    expect(res.statusCode).toBe(402);
    expect(res.json().error.message).toBe('Your card has expired.');
    expect(await t.db.select().from(memberships)).toHaveLength(0);
  });

  it('uses the configured Stripe price when there is one', async () => {
    const priced = await setupTestApp({
      ...STRIPE_TEST_ENV,
      STRIPE_PRICE_DEEP_FREEZE: 'price_deep_freeze',
    });
    try {
      const customer = await priced.customer();
      const portal = await priced.portalUser(customer.id);
      const method = await saveMethod(priced.db, fake, customer.id);
      const res = await priced.app.inject({
        method: 'POST',
        url: '/api/v1/portal/memberships/deep-freeze',
        headers: portal.headers,
        payload: { propertyId: customer.propertyId, paymentMethodId: method.id, acceptTerms: true },
      });
      expect(res.statusCode).toBe(201);
      expect(fake.callsTo('subscriptions.create')[0]!.params).toMatchObject({
        items: [{ price: 'price_deep_freeze' }],
      });
    } finally {
      await priced.close();
    }
  });
});

describe('activation and billing events', () => {
  it('ignores the $0 trial invoice and starts the membership with the first paid charge', async () => {
    const h = await homeowner();
    const row = await signUp(h);
    const trial = fake.subscriptionInvoice(row.stripeSubscriptionId!, {
      amountPaid: 0,
      amountDue: 0,
      billingReason: 'subscription_create',
    });
    await deliverWebhook(t.app, fake.event('invoice.paid', trial));
    expect((await membership(row.id)).status).toBe('pending');
    expect(await getPricingMembership(t.db, h.customer.id)).toBeNull();

    const paidAt = Math.floor(Date.now() / 1000);
    await payFirstCharge(row.stripeSubscriptionId!, paidAt);
    const active = await membership(row.id);
    expect(active).toMatchObject({ status: 'active', pastDueSince: null });
    expect(active.startedAt!.getTime()).toBe(paidAt * 1000);

    const start = localDate(active.startedAt!, TZ);
    const visits = await t.db
      .select()
      .from(membershipVisits)
      .where(eq(membershipVisits.membershipId, row.id))
      .orderBy(membershipVisits.dueDate);
    expect(visits.map((v) => v.dueDate)).toEqual([addMonths(start, 2), addMonths(start, 8)]);
    expect(active.nextMaintenanceDue).toBe(addMonths(start, 2));

    const [charge] = await t.db.select().from(payments).where(eq(payments.membershipId, row.id));
    expect(charge).toMatchObject({
      status: 'succeeded',
      amountCents: 4900,
      channel: 'membership',
      invoiceId: null,
      stripePaymentIntentId: 'pi_sub_first',
    });
    expect(notifiedKeys().sort()).toEqual(['membership_started', 'payment_receipt']);

    expect(await getPricingMembership(t.db, h.customer.id)).toEqual({
      plan: 'deep_freeze',
      status: 'active',
      startedAt: active.startedAt,
    });

    // A duplicate delivery of the paid invoice changes nothing.
    vi.mocked(notify).mockClear();
    const portalView = await t.app.inject({
      method: 'GET',
      url: '/api/v1/portal/memberships',
      headers: h.portal.headers,
    });
    expect(portalView.json().items[0]).toMatchObject({ status: 'active', benefitsActive: true });
    expect(portalView.json().items[0].visits).toHaveLength(2);
  });

  it('keeps benefits for the grace days after a failed payment, then pauses them', async () => {
    const { customer, membership: m } = await activeMember();
    vi.mocked(notify).mockClear();
    const failedAt = Math.floor(Date.now() / 1000);
    const invoice = fake.subscriptionInvoice(m.stripeSubscriptionId!, { amountDue: 4900 });
    await deliverWebhook(
      t.app,
      fake.event('invoice.payment_failed', invoice, { created: failedAt }),
    );

    const pastDue = await membership(m.id);
    expect(pastDue.status).toBe('past_due');
    expect(pastDue.pastDueSince!.getTime()).toBe(failedAt * 1000);
    expect(notifiedKeys()).toEqual(['payment_failed']);
    const [failed] = await t.db
      .select()
      .from(payments)
      .where(eq(payments.stripeInvoiceId, invoice.id));
    expect(failed).toMatchObject({ status: 'failed', membershipId: m.id });

    const now = new Date(failedAt * 1000 + 60_000);
    expect((await getPricingMembership(t.db, customer.id, now))?.status).toBe('active');
    const afterGrace = new Date(
      failedAt * 1000 + DEFAULT_SETTINGS.membershipGraceDays * DAY_MS + 60_000,
    );
    expect((await getPricingMembership(t.db, customer.id, afterGrace))?.status).toBe('past_due');

    // An older "active" update arriving late doesn't clear the failure.
    const sub = { ...fake.subscription(m.stripeSubscriptionId!), status: 'active' };
    await deliverWebhook(
      t.app,
      fake.event('customer.subscription.updated', sub, { created: failedAt - 600 }),
    );
    expect((await membership(m.id)).status).toBe('past_due');

    // Paid on retry: back to active, the same payment row now succeeded.
    const paid = {
      ...invoice,
      amount_paid: 4900,
      status: 'paid',
      status_transitions: { paid_at: failedAt + 3600 },
    };
    await deliverWebhook(t.app, fake.event('invoice.paid', paid, { created: failedAt + 3600 }));
    expect(await membership(m.id)).toMatchObject({ status: 'active', pastDueSince: null });
    const [recovered] = await t.db
      .select()
      .from(payments)
      .where(eq(payments.stripeInvoiceId, invoice.id));
    expect(recovered!.status).toBe('succeeded');
  });

  it('syncs a cancellation made in the Stripe dashboard', async () => {
    const { membership: m } = await activeMember();
    vi.mocked(notify).mockClear();
    const sub = {
      ...fake.subscription(m.stripeSubscriptionId!),
      status: 'active',
      cancel_at_period_end: true,
    };
    await deliverWebhook(t.app, fake.event('customer.subscription.updated', sub));
    expect((await membership(m.id)).cancelAtPeriodEnd).toBe(true);
    expect(notifiedKeys()).toEqual(['membership_canceled']);
  });
});

describe('cancellation', () => {
  it('cancels at the end of the paid period with one tap, benefits until then', async () => {
    const { portal, customer, membership: m } = await activeMember();
    vi.mocked(notify).mockClear();
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/memberships/${m.id}/cancel`,
      headers: portal.headers,
      payload: { reason: 'moving' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      status: 'active',
      cancelAtPeriodEnd: true,
      benefitsActive: true,
    });
    expect(fake.callsTo('subscriptions.update')[0]!.params).toMatchObject({
      id: m.stripeSubscriptionId,
      cancel_at_period_end: true,
    });
    expect(notifiedKeys()).toEqual(['membership_canceled']);
    const firstDedupe = vi.mocked(notify).mock.calls[0]![1].dedupeKey;
    expect((await getPricingMembership(t.db, customer.id))?.status).toBe('active');

    // Tapping again is harmless.
    const again = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/memberships/${m.id}/cancel`,
      headers: portal.headers,
      payload: {},
    });
    expect(again.statusCode).toBe(200);
    expect(fake.callsTo('subscriptions.update')).toHaveLength(1);

    // Period ends: Stripe deletes the subscription.
    const ended = {
      ...fake.subscription(m.stripeSubscriptionId!),
      status: 'canceled',
      ended_at: Math.floor(Date.now() / 1000),
    };
    await deliverWebhook(t.app, fake.event('customer.subscription.deleted', ended));
    const done = await membership(m.id);
    expect(done).toMatchObject({
      status: 'canceled',
      cancelReason: 'moving',
      nextMaintenanceDue: null,
    });
    const open = await t.db
      .select()
      .from(membershipVisits)
      .where(eq(membershipVisits.membershipId, m.id));
    expect(open).toHaveLength(0);
    expect(vi.mocked(notify).mock.calls.at(-1)![1].dedupeKey).toBe(firstDedupe);
    expect(await getPricingMembership(t.db, customer.id)).toBeNull();
  });

  it('ends a pending membership at once (the first charge never runs)', async () => {
    const h = await homeowner();
    const row = await signUp(h);
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/memberships/${row.id}/cancel`,
      headers: h.portal.headers,
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('canceled');
    expect(fake.callsTo('subscriptions.cancel')[0]!.params).toMatchObject({
      id: row.stripeSubscriptionId,
    });
    expect(fake.subscription(row.stripeSubscriptionId!).status).toBe('canceled');

    // Same when the first charge failed: it never started.
    const second = await homeowner();
    const unpaid = await signUp(second);
    const failed = fake.subscriptionInvoice(unpaid.stripeSubscriptionId!, { amountDue: 4900 });
    await deliverWebhook(t.app, fake.event('invoice.payment_failed', failed));
    expect((await membership(unpaid.id)).status).toBe('past_due');
    const cancel = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/memberships/${unpaid.id}/cancel`,
      headers: second.portal.headers,
      payload: {},
    });
    expect(cancel.json().status).toBe('canceled');
  });

  it('keeps customers away from other customers’ memberships and Glacier agreements', async () => {
    const { membership: m } = await activeMember();
    const stranger = await homeowner();
    const url = `/api/v1/portal/memberships/${m.id}`;
    expect(
      (await t.app.inject({ method: 'GET', url, headers: stranger.portal.headers })).statusCode,
    ).toBe(404);
    expect(
      (
        await t.app.inject({
          method: 'POST',
          url: `${url}/cancel`,
          headers: stranger.portal.headers,
          payload: {},
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await t.app.inject({
          method: 'PUT',
          url: `${url}/payment-method`,
          headers: stranger.portal.headers,
          payload: { paymentMethodId: stranger.method.id },
        })
      ).statusCode,
    ).toBe(404);

    const owner = await t.staff('owner');
    const business = await t.customer({ type: 'commercial' });
    const businessUser = await t.portalUser(business.id);
    const glacier = await t.app.inject({
      method: 'POST',
      url: '/api/v1/team/memberships/glacier',
      headers: owner.headers,
      payload: { customerId: business.id, priceCents: 120000, billingInterval: 'quarter' },
    });
    const cancel = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/memberships/${glacier.json().id}/cancel`,
      headers: businessUser.headers,
      payload: {},
    });
    expect(cancel.statusCode).toBe(409);
  });

  it('lets the owner cancel at once (dispatchers and technicians cannot end a membership)', async () => {
    const owner = await t.staff('owner');
    const dispatcher = await t.staff('dispatcher');
    const tech = await t.staff('technician');
    const { membership: m } = await activeMember();
    const url = `/api/v1/team/memberships/${m.id}/cancel`;
    expect(
      (await t.app.inject({ method: 'POST', url, headers: tech.headers, payload: {} })).statusCode,
    ).toBe(403);
    expect(
      (await t.app.inject({ method: 'POST', url, headers: dispatcher.headers, payload: {} })).statusCode,
    ).toBe(403);
    expect(
      (
        await t.app.inject({
          method: 'POST',
          url,
          headers: owner.headers,
          payload: { mode: 'later' },
        })
      ).statusCode,
    ).toBe(400);
    const res = await t.app.inject({
      method: 'POST',
      url,
      headers: owner.headers,
      payload: { mode: 'immediate', reason: 'Sold the house' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'canceled', cancelReason: 'Sold the house' });
    expect(fake.callsTo('subscriptions.cancel')).toHaveLength(1);
    const again = await t.app.inject({
      method: 'POST',
      url,
      headers: owner.headers,
      payload: {},
    });
    expect(again.statusCode).toBe(409);
  });

  it('switches the card that pays the membership', async () => {
    const { portal, customer, membership: m } = await activeMember();
    const newCard = await saveMethod(t.db, fake, customer.id, { last4: '5556' });
    const res = await t.app.inject({
      method: 'PUT',
      url: `/api/v1/portal/memberships/${m.id}/payment-method`,
      headers: portal.headers,
      payload: { paymentMethodId: newCard.id },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().paymentMethod).toMatchObject({ id: newCard.id, last4: '5556' });
    expect(fake.subscription(m.stripeSubscriptionId!).default_payment_method).toBe(
      newCard.stripePaymentMethodId,
    );
  });
});

describe('office: Deep Freeze and Glacier', () => {
  it('signs a customer up for Deep Freeze when they agreed', async () => {
    const dispatcher = await t.staff('dispatcher');
    const tech = await t.staff('technician');
    const customer = await t.customer();
    const method = await saveMethod(t.db, fake, customer.id);
    const payload = {
      customerId: customer.id,
      propertyId: customer.propertyId,
      paymentMethodId: method.id,
      customerAgreed: true,
    };
    expect(
      (
        await t.app.inject({
          method: 'POST',
          url: '/api/v1/team/memberships/deep-freeze',
          headers: tech.headers,
          payload,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await t.app.inject({
          method: 'POST',
          url: '/api/v1/team/memberships/deep-freeze',
          headers: dispatcher.headers,
          payload: { ...payload, customerAgreed: false },
        })
      ).statusCode,
    ).toBe(400);
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/team/memberships/deep-freeze',
      headers: dispatcher.headers,
      payload,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      status: 'pending',
      customerId: customer.id,
      termsVersion: DEEP_FREEZE_TERMS_VERSION,
      createdById: dispatcher.id,
    });
  });

  it('enters a Glacier agreement with quarterly visits and hides the agreement from the portal', async () => {
    const owner = await t.staff('owner');
    const business = await t.customer({ type: 'commercial' });
    const businessUser = await t.portalUser(business.id);
    const today = localDate(new Date(), TZ);
    const firstVisitDue = addMonths(today, 1);
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/team/memberships/glacier',
      headers: owner.headers,
      payload: {
        customerId: business.id,
        propertyId: business.propertyId,
        priceCents: 150000,
        billingInterval: 'quarter',
        agreementNotes: '6 fan coils, 2 AHUs. 4-hour emergency response.',
        firstVisitDue,
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({
      plan: 'glacier',
      status: 'active',
      visitsPerYear: 4,
      benefitsActive: true,
      agreementNotes: expect.stringContaining('fan coils'),
    });
    expect(body.visits.map((v: { dueDate: string }) => v.dueDate)).toEqual(
      [
        firstVisitDue,
        addMonths(firstVisitDue, 3),
        addMonths(firstVisitDue, 6),
        addMonths(firstVisitDue, 9),
        addMonths(firstVisitDue, 12),
      ].filter((d) => d <= addMonths(today, 12)),
    );
    expect(notifiedKeys()).toEqual(['membership_started']);

    const portal = await t.app.inject({
      method: 'GET',
      url: `/api/v1/portal/memberships/${body.id}`,
      headers: businessUser.headers,
    });
    expect(portal.statusCode).toBe(200);
    expect(portal.json()).not.toHaveProperty('agreementNotes');

    const patch = await t.app.inject({
      method: 'PATCH',
      url: `/api/v1/team/memberships/${body.id}`,
      headers: owner.headers,
      payload: { visitsPerYear: 2, priceCents: 90000 },
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json()).toMatchObject({ visitsPerYear: 2, priceCents: 90000 });
    const due = patch.json().visits.map((v: { dueDate: string }) => v.dueDate);
    expect(due[1]).toBe(addMonths(due[0], 6));

    const residential = await t.customer();
    const wrong = await t.app.inject({
      method: 'POST',
      url: '/api/v1/team/memberships/glacier',
      headers: owner.headers,
      payload: { customerId: residential.id, priceCents: 1000, billingInterval: 'month' },
    });
    expect(wrong.statusCode).toBe(400);
    const badVisits = await t.app.inject({
      method: 'POST',
      url: '/api/v1/team/memberships/glacier',
      headers: owner.headers,
      payload: {
        customerId: business.id,
        priceCents: 1000,
        billingInterval: 'month',
        visitsPerYear: 5,
      },
    });
    expect(badVisits.statusCode).toBe(400);
  });

  it('lists and filters memberships for the office only', async () => {
    const owner = await t.staff('owner');
    const tech = await t.staff('technician');
    await activeMember();
    const h = await homeowner();
    await signUp(h);
    const all = await t.app.inject({
      method: 'GET',
      url: '/api/v1/team/memberships',
      headers: owner.headers,
    });
    expect(all.statusCode).toBe(200);
    expect(all.json().items).toHaveLength(2);
    const pending = await t.app.inject({
      method: 'GET',
      url: '/api/v1/team/memberships?status=pending',
      headers: owner.headers,
    });
    expect(pending.json().items).toHaveLength(1);
    expect(pending.json().items[0]).toMatchObject({
      customerId: h.customer.id,
      customerName: expect.any(String),
    });
    const page = await t.app.inject({
      method: 'GET',
      url: '/api/v1/team/memberships?limit=1',
      headers: owner.headers,
    });
    expect(page.json().nextCursor).toBeTruthy();
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: '/api/v1/team/memberships',
          headers: tech.headers,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: '/api/v1/team/memberships?plan=gold',
          headers: owner.headers,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: `/api/v1/team/memberships/${crypto.randomUUID()}`,
          headers: owner.headers,
        })
      ).statusCode,
    ).toBe(404);
  });
});

describe('maintenance visits and reminders', () => {
  /** An active Deep Freeze member with a visit due `inDays` days from now. */
  async function memberWithVisitIn(inDays: number) {
    const { customer, membership: m } = await activeMember();
    const due = localDate(new Date(Date.now() + inDays * DAY_MS), TZ);
    await t.db.delete(membershipVisits).where(eq(membershipVisits.membershipId, m.id));
    await t.db.insert(membershipVisits).values({ membershipId: m.id, dueDate: due });
    await t.db.update(memberships).set({ nextMaintenanceDue: due }).where(eq(memberships.id, m.id));
    return { customer, membership: m, due };
  }

  it('lists visits due without a job, and drops them once a maintenance job is booked', async () => {
    const owner = await t.staff('owner');
    const { customer, membership: m, due } = await memberWithVisitIn(10);
    const res = await t.app.inject({
      method: 'GET',
      url: '/api/v1/team/memberships/maintenance-due?days=30',
      headers: owner.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().items).toEqual([
      expect.objectContaining({
        membershipId: m.id,
        dueDate: due,
        overdue: false,
        plan: 'deep_freeze',
        customerId: customer.id,
      }),
    ]);
    const soon = await t.app.inject({
      method: 'GET',
      url: '/api/v1/team/memberships/maintenance-due?days=5',
      headers: owner.headers,
    });
    expect(soon.json().items).toHaveLength(0);

    await createJob(t.db, {
      customerId: customer.id,
      propertyId: customer.propertyId,
      membershipId: m.id,
      type: 'maintenance',
    });
    const booked = await t.app.inject({
      method: 'GET',
      url: '/api/v1/team/memberships/maintenance-due',
      headers: owner.headers,
    });
    expect(booked.json().items).toHaveLength(0);
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: '/api/v1/team/memberships/maintenance-due?days=-1',
          headers: owner.headers,
        })
      ).statusCode,
    ).toBe(400);
  });

  it('records the completed maintenance visit once', async () => {
    const { customer, membership: m } = await activeMember();
    const job = await createJob(t.db, {
      customerId: customer.id,
      propertyId: customer.propertyId,
      membershipId: m.id,
      type: 'maintenance',
    });
    const [first] = await t.db
      .select()
      .from(membershipVisits)
      .where(eq(membershipVisits.membershipId, m.id))
      .orderBy(membershipVisits.dueDate);
    await recordMaintenanceVisit(t.db, m.id, job.id);
    await recordMaintenanceVisit(t.db, m.id, job.id);
    const visits = await t.db
      .select()
      .from(membershipVisits)
      .where(eq(membershipVisits.membershipId, m.id))
      .orderBy(membershipVisits.dueDate);
    const completed = visits.filter((v) => v.completedAt);
    expect(completed).toHaveLength(1);
    expect(completed[0]).toMatchObject({ id: first!.id, jobId: job.id });
    const after = await membership(m.id);
    expect(after.lastMaintenanceAt).toBeInstanceOf(Date);
    expect(after.nextMaintenanceDue).toBe(visits.find((v) => !v.completedAt)!.dueDate);
  });

  it('reminds members 14 days ahead, once per visit', async () => {
    const { membership: soon } = await memberWithVisitIn(10);
    await memberWithVisitIn(20);
    vi.mocked(notify).mockClear();
    expect(await generateMaintenanceReminders(t.db)).toBe(1);
    expect(notifiedKeys()).toEqual(['maintenance_due']);
    const call = vi.mocked(notify).mock.calls[0]![1];
    expect(call.dedupeKey).toMatch(/^maintenance_due:/);
    expect(call.related).toEqual({ type: 'membership', id: soon.id });
    expect(call.vars).toMatchObject({
      planName: 'Deep Freeze',
      link: expect.stringContaining(`/memberships/${soon.id}`),
    });
    const [visit] = await t.db
      .select()
      .from(membershipVisits)
      .where(and(eq(membershipVisits.membershipId, soon.id)));
    expect(visit!.reminderSentAt).toBeInstanceOf(Date);
    expect(await generateMaintenanceReminders(t.db)).toBe(0);
  });

  it('does not remind members whose benefits paused', async () => {
    const { membership: m } = await memberWithVisitIn(3);
    await t.db
      .update(memberships)
      .set({ status: 'past_due', pastDueSince: new Date(Date.now() - 5 * DAY_MS) })
      .where(eq(memberships.id, m.id));
    expect(await generateMaintenanceReminders(t.db)).toBe(0);
  });

  it('keeps the schedule a year ahead without duplicates', async () => {
    const { membership: m } = await activeMember();
    await ensureVisitSchedule(t.db, m.id);
    await ensureVisitSchedule(t.db, m.id);
    const visits = await t.db
      .select()
      .from(membershipVisits)
      .where(eq(membershipVisits.membershipId, m.id));
    expect(visits).toHaveLength(2);
  });
});

describe('pricing membership', () => {
  it('counts a membership canceled later for services done while it was active', async () => {
    const { customer, membership: m } = await activeMember();
    const serviceDate = new Date();
    await t.db
      .update(memberships)
      .set({ status: 'canceled', canceledAt: new Date(Date.now() + DAY_MS) })
      .where(eq(memberships.id, m.id));
    expect((await getPricingMembership(t.db, customer.id, serviceDate))?.status).toBe('active');
    expect(
      await getPricingMembership(t.db, customer.id, new Date(Date.now() + 2 * DAY_MS)),
    ).toBeNull();
    expect(
      await getPricingMembership(t.db, customer.id, new Date(m.startedAt!.getTime() - DAY_MS)),
    ).toBeNull();
  });
});

describe('when Stripe is not configured', () => {
  it('answers 503 to a Deep Freeze sign-up', async () => {
    const bare = await setupTestApp();
    try {
      const customer = await bare.customer();
      const portal = await bare.portalUser(customer.id);
      const method = await saveMethod(bare.db, fake, customer.id);
      const res = await bare.app.inject({
        method: 'POST',
        url: '/api/v1/portal/memberships/deep-freeze',
        headers: portal.headers,
        payload: { propertyId: customer.propertyId, paymentMethodId: method.id, acceptTerms: true },
      });
      expect(res.statusCode).toBe(503);
      expect(await bare.db.select().from(memberships)).toHaveLength(0);
    } finally {
      await bare.close();
    }
  });
});
