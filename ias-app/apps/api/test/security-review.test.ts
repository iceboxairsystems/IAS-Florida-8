/**
 * Regression tests for the backend security review (docs/SECURITY.md,
 * "Review findings"): rate-limit keys, error responses, who may commit a
 * customer account to charges, and races (double booking, double invoice,
 * double signature, double payment).
 */
import { randomBytes } from 'node:crypto';
import { and, eq, ne } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';
import {
  estimateLines,
  estimateOptions,
  estimates,
  invoices,
  jobAssignments,
  jobs,
  payments,
} from '../src/db/schema';
import { setStripeForTests } from '../src/lib/stripe';
import { ROUTE_LIMITS } from '../src/lib/rate-limit';
import { SIGNATURE_PNG } from '../src/modules/estimates/testing';
import { FakeStripe } from '../src/modules/payments/testing/fake-stripe';
import { createInvoice, saveMethod, STRIPE_TEST_ENV } from '../src/modules/payments/testing/fixtures';
import { setupTestApp, testConfig, type TestContext } from './helpers';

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

const json = (payload: unknown) => ({ 'content-type': 'application/json', ...(payload as object) });

// ---------------------------------------------------------------------------
// Rate limits
// ---------------------------------------------------------------------------

describe('global rate limit', () => {
  it('cannot be bypassed by sending a different made-up bearer token on each request', async () => {
    const remoteAddress = '10.77.0.1';
    const statuses: number[] = [];
    // The global limit is 300 per minute; send a few more, each with a new fake token.
    for (let batch = 0; batch < 7; batch++) {
      const results = await Promise.all(
        Array.from({ length: 50 }, () =>
          t.app.inject({
            method: 'GET',
            url: '/api/v1/auth/me',
            remoteAddress,
            headers: { authorization: `Bearer ${randomBytes(32).toString('base64url')}` },
          }),
        ),
      );
      statuses.push(...results.map((r) => r.statusCode));
    }
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);

    // A real session from the same address has its own bucket.
    const owner = await t.staff('owner');
    const res = await t.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      remoteAddress,
      headers: owner.headers,
    });
    expect(res.statusCode).toBe(200);
  });

  it('limits PDF rendering per session', async () => {
    const customer = await t.customer();
    const portal = await t.portalUser(customer.id);
    const invoice = await createInvoice(t.db, { customerId: customer.id, propertyId: customer.propertyId });
    const url = `/api/v1/portal/invoices/${invoice.id}/pdf`;
    for (let i = 0; i < ROUTE_LIMITS.pdf.max; i++) {
      const res = await t.app.inject({ method: 'GET', url, headers: portal.headers });
      expect(res.statusCode).toBe(200);
    }
    const limited = await t.app.inject({ method: 'GET', url, headers: portal.headers });
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe('rate_limited');
  });

  it('limits Stripe SetupIntents a customer can create (card-testing protection)', async () => {
    const customer = await t.customer();
    const portal = await t.portalUser(customer.id);
    const url = '/api/v1/portal/payment-methods/setup-intent';
    for (let i = 0; i < ROUTE_LIMITS.setupIntent.max; i++) {
      const res = await t.app.inject({ method: 'POST', url, headers: portal.headers });
      expect(res.statusCode).toBe(200);
    }
    const limited = await t.app.inject({ method: 'POST', url, headers: portal.headers });
    expect(limited.statusCode).toBe(429);
  });
});

// ---------------------------------------------------------------------------
// Error responses
// ---------------------------------------------------------------------------

describe('error responses', () => {
  it('never echo the message of a dependency error that carries a 4xx status', async () => {
    const config = testConfig();
    const handle = createDb(config.DATABASE_URL, { max: 1 });
    const app = await buildApp({ config, db: handle.db, logger: false });
    app.get('/__review/dependency-error', async () => {
      // What a Stripe SDK error looks like: a statusCode and an internal message.
      throw Object.assign(new Error("No such customer: 'cus_INTERNAL123'"), {
        statusCode: 404,
        type: 'StripeInvalidRequestError',
      });
    });
    await app.ready();
    try {
      const res = await app.inject({ method: 'GET', url: '/__review/dependency-error' });
      expect(res.statusCode).toBe(404);
      expect(res.body).not.toContain('cus_INTERNAL123');
      expect(res.json().error.message).toBe('The request could not be processed');

      // Fastify's own client errors keep their (safe) message.
      const bad = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'ias-app' },
        payload: '{not json',
      });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().error.message).toMatch(/json/i);
    } finally {
      await app.close();
      await handle.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Production configuration
// ---------------------------------------------------------------------------

describe('production configuration', () => {
  const productionEnv = (overrides: Record<string, string> = {}) => ({
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://ias:secret@db.internal:5432/ias',
    APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    APP_HMAC_KEY: randomBytes(32).toString('base64'),
    STRIPE_SECRET_KEY: 'sk_live_x',
    STRIPE_WEBHOOK_SECRET: 'whsec_x',
    SMS_PROVIDER: 'twilio',
    EMAIL_PROVIDER: 'smtp',
    STORAGE_DRIVER: 's3',
    CORS_ORIGINS: 'https://app.iasflorida.com,https://team.iasflorida.com,capacitor://localhost,https://localhost',
    PUBLIC_CLIENT_APP_URL: 'https://app.iasflorida.com',
    PUBLIC_TEAM_APP_URL: 'https://team.iasflorida.com',
    ...overrides,
  });

  it('starts with HTTPS origins and the Capacitor origins', () => {
    const config = loadConfig(productionEnv());
    expect(config.COOKIE_SECURE).toBe(true);
  });

  it('refuses http origins, the development defaults, insecure cookies and http app links', () => {
    expect(() => loadConfig(productionEnv({ CORS_ORIGINS: 'https://app.iasflorida.com,http://evil.example' }))).toThrow(
      /CORS_ORIGINS/,
    );
    const { CORS_ORIGINS: _unused, ...withoutOrigins } = productionEnv();
    expect(() => loadConfig(withoutOrigins)).toThrow(/CORS_ORIGINS/);
    expect(() => loadConfig(productionEnv({ CORS_ORIGINS: '*' }))).toThrow(/CORS_ORIGINS/);
    expect(() => loadConfig(productionEnv({ COOKIE_SECURE: 'false' }))).toThrow(/COOKIE_SECURE/);
    expect(() => loadConfig(productionEnv({ PUBLIC_TEAM_APP_URL: 'http://team.iasflorida.com' }))).toThrow(
      /PUBLIC_TEAM_APP_URL/,
    );
  });
});

// ---------------------------------------------------------------------------
// Only people who may approve work can commit the account to charges
// ---------------------------------------------------------------------------

describe('portal users without approval rights', () => {
  async function household() {
    const customer = await t.customer();
    const approver = await t.portalUser(customer.id, { canApprove: true });
    const viewer = await t.portalUser(customer.id, { canApprove: false });
    const method = await saveMethod(t.db, fake, customer.id);
    return { customer, approver, viewer, method };
  }

  it('cannot sign up for Deep Freeze', async () => {
    const h = await household();
    const payload = { propertyId: h.customer.propertyId, paymentMethodId: h.method.id, acceptTerms: true };
    const denied = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/memberships/deep-freeze',
      headers: h.viewer.headers,
      payload,
    });
    expect(denied.statusCode).toBe(403);
    const allowed = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/memberships/deep-freeze',
      headers: h.approver.headers,
      payload,
    });
    expect(allowed.statusCode).toBe(201);
  });

  it('cannot cancel a membership or change the card that pays it', async () => {
    const h = await household();
    const signup = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/memberships/deep-freeze',
      headers: h.approver.headers,
      payload: { propertyId: h.customer.propertyId, paymentMethodId: h.method.id, acceptTerms: true },
    });
    expect(signup.statusCode).toBe(201);
    const id = signup.json().id as string;
    const cancel = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/memberships/${id}/cancel`,
      headers: h.viewer.headers,
      payload: {},
    });
    expect(cancel.statusCode).toBe(403);
    const change = await t.app.inject({
      method: 'PUT',
      url: `/api/v1/portal/memberships/${id}/payment-method`,
      headers: h.viewer.headers,
      payload: { paymentMethodId: h.method.id },
    });
    expect(change.statusCode).toBe(403);
    // Reading it is fine.
    const read = await t.app.inject({
      method: 'GET',
      url: `/api/v1/portal/memberships/${id}`,
      headers: h.viewer.headers,
    });
    expect(read.statusCode).toBe(200);
  });

  it('cannot authorize autopay (turning it off is allowed)', async () => {
    const h = await household();
    const on = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/autopay',
      headers: h.viewer.headers,
      payload: { paymentMethodId: h.method.id, enabled: true, acceptTerms: true },
    });
    expect(on.statusCode).toBe(403);
    const off = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/autopay',
      headers: h.viewer.headers,
      payload: { paymentMethodId: h.method.id, enabled: false },
    });
    expect(off.statusCode).toBe(200);
    const approverOn = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/autopay',
      headers: h.approver.headers,
      payload: { paymentMethodId: h.method.id, enabled: true, acceptTerms: true },
    });
    expect(approverOn.statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// Races
// ---------------------------------------------------------------------------

describe('concurrent requests', () => {
  it('two dispatchers booking the same technician at the same time: one wins, the other gets the conflict', async () => {
    const dispatcher = await t.staff('dispatcher');
    const tech = await t.staff('technician');
    const customers = await Promise.all([t.customer(), t.customer(), t.customer()]);
    const window = { start: '2027-01-05T15:00:00.000Z', end: '2027-01-05T17:00:00.000Z' };
    const results = await Promise.all(
      customers.map((c) =>
        t.app.inject({
          method: 'POST',
          url: '/api/v1/team/jobs',
          headers: dispatcher.headers,
          payload: {
            customerId: c.id,
            propertyId: c.propertyId,
            type: 'service_call',
            summary: 'No cooling',
            window,
            technicianIds: [tech.id],
          },
        }),
      ),
    );
    const statuses = results.map((r) => r.statusCode).sort();
    expect(statuses).toEqual([201, 409, 409]);
    const booked = await t.db
      .select({ id: jobAssignments.jobId })
      .from(jobAssignments)
      .where(eq(jobAssignments.staffUserId, tech.id));
    expect(booked).toHaveLength(1);
  });

  it('building the invoice of a job twice at once creates one invoice', async () => {
    const dispatcher = await t.staff('dispatcher');
    const customer = await t.customer();
    const [job] = await t.db
      .insert(jobs)
      .values({
        customerId: customer.id,
        propertyId: customer.propertyId,
        type: 'service_call',
        status: 'completed',
        summary: 'Diagnostic',
        diagnosticVisit: true,
        startedAt: new Date('2026-11-20T15:00:00Z'),
        completedAt: new Date('2026-11-20T16:00:00Z'),
      })
      .returning();
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        t.app.inject({
          method: 'POST',
          url: `/api/v1/team/invoices/from-job/${job!.id}`,
          headers: dispatcher.headers,
          payload: { issue: false },
        }),
      ),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 200, 201]);
    const ids = new Set(results.map((r) => r.json().invoice.id as string));
    expect(ids.size).toBe(1);
    const rows = await t.db
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.jobId, job!.id), ne(invoices.status, 'void')));
    expect(rows).toHaveLength(1);
  });

  it('signing the same estimate twice at once seals it once', async () => {
    const customer = await t.customer();
    const portal = await t.portalUser(customer.id);
    const [estimate] = await t.db
      .insert(estimates)
      .values({
        customerId: customer.id,
        propertyId: customer.propertyId,
        title: 'Replace capacitor',
        status: 'sent',
        sentAt: new Date(),
        validUntil: new Date(Date.now() + 7 * 24 * 3600_000),
      })
      .returning();
    const [option] = await t.db
      .insert(estimateOptions)
      .values({ estimateId: estimate!.id, name: 'Option 1' })
      .returning();
    await t.db.insert(estimateLines).values({
      optionId: option!.id,
      kind: 'material',
      description: 'Capacitor',
      quantity: 1,
      unitPriceCents: 18_000,
      unitCostCents: 2_000,
    });
    const results = await Promise.all(
      [1, 2, 3].map((n) =>
        t.app.inject({
          method: 'POST',
          url: `/api/v1/portal/estimates/${estimate!.id}/sign`,
          headers: portal.headers,
          payload: { optionId: option!.id, signerName: `Signer ${n}`, signaturePng: SIGNATURE_PNG },
        }),
      ),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409, 409]);
  });

  it('recording the full balance twice at once records it once', async () => {
    const dispatcher = await t.staff('dispatcher');
    const customer = await t.customer();
    const invoice = await createInvoice(t.db, {
      customerId: customer.id,
      propertyId: customer.propertyId,
      totalCents: 25_000,
    });
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        t.app.inject({
          method: 'POST',
          url: `/api/v1/team/invoices/${invoice.id}/payments/offline`,
          headers: json(dispatcher.headers),
          payload: { method: 'cash', amountCents: 25_000 },
        }),
      ),
    );
    // The others see the invoice already paid.
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409, 409]);
    const rows = await t.db.select().from(payments).where(eq(payments.invoiceId, invoice.id));
    expect(rows).toHaveLength(1);
  });
});
