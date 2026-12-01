import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AUTOPAY_TERMS_VERSION } from '@ias/shared';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { auditLog, memberships, savedPaymentMethods } from '../../db/schema';
import { setStripeForTests } from '../../lib/stripe';
import { FakeStripe } from './testing/fake-stripe';
import { saveMethod, STRIPE_TEST_ENV } from './testing/fixtures';

const fake = new FakeStripe();
let t: TestContext;

beforeAll(async () => {
  t = await setupTestApp(STRIPE_TEST_ENV);
  setStripeForTests(fake.asStripe());
});
beforeEach(async () => {
  await t.reset();
  fake.reset();
});
afterAll(async () => {
  setStripeForTests(null);
  await t.close();
});

async function member() {
  const customer = await t.customer();
  const portal = await t.portalUser(customer.id);
  return { customer, portal };
}

describe('adding a card or bank account', () => {
  it('creates an off-session SetupIntent for card and bank and saves the method on confirm', async () => {
    const { customer, portal } = await member();
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/payment-methods/setup-intent',
      headers: portal.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ publishableKey: 'pk_test_fake' });
    const [call] = fake.callsTo('setupIntents.create');
    expect(call!.params).toMatchObject({
      usage: 'off_session',
      payment_method_types: ['card', 'us_bank_account'],
      metadata: { customerId: customer.id },
    });
    expect(call!.idempotencyKey).toMatch(/^ias-seti-/);

    const pm = fake.addPaymentMethod('us_bank_account', { last4: '1111' });
    fake.completeSetupIntent(res.json().setupIntentId, pm.id);
    const confirm = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/payment-methods/confirm',
      headers: portal.headers,
      payload: { setupIntentId: res.json().setupIntentId },
    });
    expect(confirm.statusCode).toBe(200);
    expect(confirm.json()).toMatchObject({
      type: 'us_bank_account',
      bankName: 'STRIPE TEST BANK',
      last4: '1111',
      isDefault: true,
    });
    expect(JSON.stringify(confirm.json())).not.toContain('pm_');

    // Confirming twice (or the webhook arriving too) keeps a single row.
    await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/payment-methods/confirm',
      headers: portal.headers,
      payload: { setupIntentId: res.json().setupIntentId },
    });
    expect(await t.db.select().from(savedPaymentMethods)).toHaveLength(1);
  });

  it('waits for bank verification and rejects bad or foreign setup ids', async () => {
    const { portal } = await member();
    const other = await member();
    const mine = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/payment-methods/setup-intent',
      headers: portal.headers,
    });
    const theirs = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/payment-methods/setup-intent',
      headers: other.portal.headers,
    });
    fake.completeSetupIntent(
      mine.json().setupIntentId,
      fake.addPaymentMethod('us_bank_account').id,
      'processing',
    );
    fake.completeSetupIntent(theirs.json().setupIntentId, fake.addPaymentMethod('card').id);
    const url = '/api/v1/portal/payment-methods/confirm';

    const processing = await t.app.inject({
      method: 'POST',
      url,
      headers: portal.headers,
      payload: { setupIntentId: mine.json().setupIntentId },
    });
    expect(processing.statusCode).toBe(409);
    const foreign = await t.app.inject({
      method: 'POST',
      url,
      headers: portal.headers,
      payload: { setupIntentId: theirs.json().setupIntentId },
    });
    expect(foreign.statusCode).toBe(404);
    const invalid = await t.app.inject({
      method: 'POST',
      url,
      headers: portal.headers,
      payload: { setupIntentId: 'pi_123' },
    });
    expect(invalid.statusCode).toBe(400);
    expect(
      (await t.app.inject({ method: 'POST', url, payload: { setupIntentId: 'seti_1' } }))
        .statusCode,
    ).toBe(401);
  });
});

describe('GET/DELETE /portal/payment-methods', () => {
  it('lists only the customer’s own methods, without Stripe ids', async () => {
    const { customer, portal } = await member();
    const other = await member();
    await saveMethod(t.db, fake, customer.id);
    await saveMethod(t.db, fake, other.customer.id);
    const res = await t.app.inject({
      method: 'GET',
      url: '/api/v1/portal/payment-methods',
      headers: portal.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().items).toHaveLength(1);
    expect(res.json().items[0]).toMatchObject({
      brand: 'visa',
      last4: '4242',
      expMonth: 12,
      expYear: 2030,
      usedByMembership: false,
    });
    expect(res.json().items[0]).not.toHaveProperty('stripePaymentMethodId');
  });

  it('removes a method in Stripe and here, and moves the default', async () => {
    const { customer, portal } = await member();
    const first = await saveMethod(t.db, fake, customer.id);
    const second = await saveMethod(t.db, fake, customer.id, { last4: '1881' });
    await t.db
      .update(savedPaymentMethods)
      .set({ isDefault: false })
      .where(eq(savedPaymentMethods.id, second.id));
    const res = await t.app.inject({
      method: 'DELETE',
      url: `/api/v1/portal/payment-methods/${first.id}`,
      headers: portal.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(fake.callsTo('paymentMethods.detach')[0]!.params).toEqual({
      id: first.stripePaymentMethodId,
    });
    const list = await t.app.inject({
      method: 'GET',
      url: '/api/v1/portal/payment-methods',
      headers: portal.headers,
    });
    expect(list.json().items).toEqual([
      expect.objectContaining({ id: second.id, isDefault: true }),
    ]);
  });

  it('keeps a method that pays a running membership', async () => {
    const { customer, portal } = await member();
    const method = await saveMethod(t.db, fake, customer.id);
    await t.db.insert(memberships).values({
      customerId: customer.id,
      plan: 'deep_freeze',
      status: 'active',
      priceCents: 4900,
      visitsPerYear: 2,
      savedPaymentMethodId: method.id,
      startedAt: new Date(),
    });
    const res = await t.app.inject({
      method: 'DELETE',
      url: `/api/v1/portal/payment-methods/${method.id}`,
      headers: portal.headers,
    });
    expect(res.statusCode).toBe(409);
    const list = await t.app.inject({
      method: 'GET',
      url: '/api/v1/portal/payment-methods',
      headers: portal.headers,
    });
    expect(list.json().items[0].usedByMembership).toBe(true);
  });

  it('answers 404 for another customer’s method', async () => {
    const { portal } = await member();
    const other = await member();
    const theirs = await saveMethod(t.db, fake, other.customer.id);
    const res = await t.app.inject({
      method: 'DELETE',
      url: `/api/v1/portal/payment-methods/${theirs.id}`,
      headers: portal.headers,
    });
    expect(res.statusCode).toBe(404);
    expect(fake.callsTo('paymentMethods.detach')).toHaveLength(0);
  });
});

describe('POST /portal/autopay', () => {
  it('needs the card-on-file authorization and records who accepted which version', async () => {
    const { customer, portal } = await member();
    const method = await saveMethod(t.db, fake, customer.id);
    const missingTerms = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/autopay',
      headers: portal.headers,
      payload: { paymentMethodId: method.id, enabled: true },
    });
    expect(missingTerms.statusCode).toBe(400);
    expect(missingTerms.json().error.fields.acceptTerms).toBeTruthy();

    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/autopay',
      headers: portal.headers,
      payload: { paymentMethodId: method.id, enabled: true, acceptTerms: true },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().items[0]).toMatchObject({ autopayEnabled: true });
    const [row] = await t.db
      .select()
      .from(savedPaymentMethods)
      .where(eq(savedPaymentMethods.id, method.id));
    expect(row).toMatchObject({
      autopayAuthorizedByPortalUserId: portal.id,
      autopayTermsVersion: AUTOPAY_TERMS_VERSION,
    });
    expect(row!.autopayAuthorizedAt).toBeInstanceOf(Date);
    const audits = await t.db.select().from(auditLog).where(eq(auditLog.action, 'autopay.enabled'));
    expect(audits[0]!.metadata).toMatchObject({ termsVersion: AUTOPAY_TERMS_VERSION });
  });

  it('keeps a single autopay method and can be turned off', async () => {
    const { customer, portal } = await member();
    const a = await saveMethod(t.db, fake, customer.id, { autopay: true });
    const b = await saveMethod(t.db, fake, customer.id, { last4: '1881' });
    await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/autopay',
      headers: portal.headers,
      payload: { paymentMethodId: b.id, enabled: true, acceptTerms: true },
    });
    const on = await t.db
      .select({ id: savedPaymentMethods.id })
      .from(savedPaymentMethods)
      .where(
        and(
          eq(savedPaymentMethods.customerId, customer.id),
          eq(savedPaymentMethods.autopayEnabled, true),
        ),
      );
    expect(on).toEqual([{ id: b.id }]);
    expect(a.id).not.toBe(b.id);

    const off = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/autopay',
      headers: portal.headers,
      payload: { paymentMethodId: b.id, enabled: false },
    });
    expect(off.statusCode).toBe(200);
    expect(off.json().items.every((m: { autopayEnabled: boolean }) => !m.autopayEnabled)).toBe(
      true,
    );
  });

  it('answers 404 for another customer’s method and 401 without a session', async () => {
    const { portal } = await member();
    const other = await member();
    const theirs = await saveMethod(t.db, fake, other.customer.id);
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/autopay',
      headers: portal.headers,
      payload: { paymentMethodId: theirs.id, enabled: true, acceptTerms: true },
    });
    expect(res.statusCode).toBe(404);
    expect(
      (await t.app.inject({ method: 'POST', url: '/api/v1/portal/autopay', payload: {} }))
        .statusCode,
    ).toBe(401);
  });
});

describe('team view of saved methods', () => {
  it('shows brand/last4 to the office, not to technicians', async () => {
    const owner = await t.staff('owner');
    const tech = await t.staff('technician');
    const customer = await t.customer();
    await saveMethod(t.db, fake, customer.id, { autopay: true });
    const url = `/api/v1/team/customers/${customer.id}/payment-methods`;
    const res = await t.app.inject({ method: 'GET', url, headers: owner.headers });
    expect(res.statusCode).toBe(200);
    expect(res.json().items[0]).toMatchObject({ last4: '4242', autopayEnabled: true });
    expect((await t.app.inject({ method: 'GET', url, headers: tech.headers })).statusCode).toBe(
      403,
    );
    expect((await t.app.inject({ method: 'GET', url })).statusCode).toBe(401);
    const unknown = await t.app.inject({
      method: 'GET',
      url: `/api/v1/team/customers/${crypto.randomUUID()}/payment-methods`,
      headers: owner.headers,
    });
    expect(unknown.statusCode).toBe(404);
  });

  it('lets the office turn autopay off and remove a card at the customer’s request', async () => {
    const dispatcher = await t.staff('dispatcher');
    const customer = await t.customer();
    const method = await saveMethod(t.db, fake, customer.id, { autopay: true });
    const cannotEnable = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/customers/${customer.id}/autopay`,
      headers: dispatcher.headers,
      payload: { paymentMethodId: method.id, enabled: true },
    });
    expect(cannotEnable.statusCode).toBe(400);
    const off = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/customers/${customer.id}/autopay`,
      headers: dispatcher.headers,
      payload: { paymentMethodId: method.id, enabled: false },
    });
    expect(off.statusCode).toBe(200);
    expect(off.json().items[0].autopayEnabled).toBe(false);

    const removed = await t.app.inject({
      method: 'DELETE',
      url: `/api/v1/team/customers/${customer.id}/payment-methods/${method.id}`,
      headers: dispatcher.headers,
    });
    expect(removed.statusCode).toBe(200);
    const other = await t.customer();
    const wrongCustomer = await t.app.inject({
      method: 'DELETE',
      url: `/api/v1/team/customers/${other.id}/payment-methods/${method.id}`,
      headers: dispatcher.headers,
    });
    expect(wrongCustomer.statusCode).toBe(404);
  });
});
