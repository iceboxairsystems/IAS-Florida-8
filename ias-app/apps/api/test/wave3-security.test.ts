/**
 * Wave 3 security fixes (docs/SECURITY.md §12): one regression test per finding.
 *
 * - F-api-security-1 / F-client-auth-2: a sign-up never lets an unverified contact act as a verified one.
 * - F-client-auth-3: rejected and disabled customers learn it after proving the contact is theirs.
 * - F-api-security-2: tokens in URLs never reach the log.
 * - F-api-security-3: Idempotency-Key is honoured on money POSTs.
 * - F-api-security-4: price overrides and discounts on estimate lines are audited.
 * - F-api-security-5: HOST defaults to the loopback interface outside production.
 * - F-api-security-6: phone numbers in CSV exports are not mangled by the formula guard.
 * - F-database-14: deleting a customer deletes the Stripe customer and detaches its cards.
 * - F-team-office-a-2: the attempt that locks a staff account answers "locked".
 */
import { PassThrough } from 'node:stream';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Page, RegistrationDto } from '@ias/shared';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { auditLog, customers, estimateLines, otpCodes, payments, portalUsers, priceBookItems, sessions } from '../src/db/schema';
import { redactUrl } from '../src/lib/log-redaction';
import { setStripeForTests } from '../src/lib/stripe';
import { escapeFormula, toCsv } from '../src/modules/reports/csv';
import { customersCsv } from '../src/modules/reports/dto';
import { client, staffWithPassword, type TestClient } from '../src/modules/auth/test-support';
import type { NotifyInput } from '../src/modules/notifications/service';
import type * as NotificationsServiceModule from '../src/modules/notifications/service';
import { FakeStripe } from '../src/modules/payments/testing/fake-stripe';
import { createInvoice, saveMethod, STRIPE_TEST_ENV } from '../src/modules/payments/testing/fixtures';
import { seedPriceBook } from '../src/modules/pricebook/seed';
import { createJob } from '../src/modules/estimates/testing';
import { setupTestApp, type TestActor, type TestContext } from './helpers';

const outbox = vi.hoisted(() => [] as NotifyInput[]);
vi.mock('../src/modules/notifications/service', async (importOriginal) => ({
  ...(await importOriginal<typeof NotificationsServiceModule>()),
  notify: vi.fn(async (_db: unknown, input: NotifyInput) => {
    outbox.push(input);
  }),
}));

const fake = new FakeStripe();
let t: TestContext;

beforeAll(async () => {
  process.env.AUTH_RESPONSE_FLOOR_MS = '0';
  t = await setupTestApp(STRIPE_TEST_ENV);
  setStripeForTests(fake.asStripe());
});
beforeEach(async () => {
  outbox.length = 0;
  fake.reset();
  await t.reset();
});
afterAll(async () => {
  setStripeForTests(null);
  await t.close();
});

const REQUEST_CODE = '/api/v1/auth/portal/request-code';
const VERIFY = '/api/v1/auth/portal/verify-code';
const REGISTER = '/api/v1/auth/portal/register';

const codesTo = (destination: string) =>
  outbox.filter((m) => m.key === 'login_code' && (m.to?.phone === destination || m.to?.email === destination));
const lastCodeTo = (destination: string) => {
  const list = codesTo(destination);
  return list.length ? String(list[list.length - 1]!.vars.code) : undefined;
};
const messagesTo = (destination: string) =>
  outbox.filter((m) => m.to?.phone === destination || m.to?.email === destination);

async function userByPhone(phone: string) {
  const [row] = await t.db.select().from(portalUsers).where(eq(portalUsers.phone, phone));
  return row;
}

// ---------------------------------------------------------------------------
// Sign-up: only the contact that received the code counts
// ---------------------------------------------------------------------------

describe('customer sign-up trusts only the verified contact (F-api-security-1, F-client-auth-2)', () => {
  const VICTIM_PHONE = '+13055550111';
  const VICTIM_EMAIL = 'james.carter@example.com';
  const ATTACKER_PHONE = '+13055550291';

  async function jamesCarterCustomer() {
    return t.customer({ displayName: 'James Carter', phone: VICTIM_PHONE, email: VICTIM_EMAIL });
  }

  it('attack: a sign-up with the attacker’s phone and the victim’s email stores the phone only, never messages the victim and is not matched on the email', async () => {
    const victim = await jamesCarterCustomer();
    const owner = await t.staff('owner');
    const attacker = client(t);
    const res = await attacker.post(REGISTER, {
      name: '[QA] James Carter',
      phone: ATTACKER_PHONE,
      email: VICTIM_EMAIL,
      language: 'en',
      smsConsent: true,
    });
    expect(res.statusCode).toBe(202);
    const account = await userByPhone(ATTACKER_PHONE);
    expect(account).toMatchObject({ status: 'pending', phone: ATTACKER_PHONE, email: null });
    expect(account!.signupDetails).toContain('not verified');
    expect(account!.signupDetails).toContain(VICTIM_EMAIL);
    // The code went to the attacker's own phone only.
    expect(lastCodeTo(ATTACKER_PHONE)).toMatch(/^\d{6}$/);
    expect(messagesTo(VICTIM_EMAIL)).toHaveLength(0);

    const verified = await attacker.post(VERIFY, { phone: ATTACKER_PHONE, code: lastCodeTo(ATTACKER_PHONE) });
    expect(verified.statusCode).toBe(200);
    expect(verified.json()).toMatchObject({ next: 'awaiting_approval', who: { status: 'pending', email: null } });
    // The registration confirmation goes to the verified phone, never to the victim's inbox.
    const received = outbox.filter((m) => m.key === 'registration_received');
    expect(received).toHaveLength(1);
    expect(received[0]!.to).toMatchObject({ phone: ATTACKER_PHONE });
    expect(received[0]!.channels).toEqual(['sms']);
    expect(messagesTo(VICTIM_EMAIL)).toHaveLength(0);

    // The office sees which contact is verified, and James Carter is not suggested through the email.
    const list = await t.app.inject({ method: 'GET', url: '/api/v1/team/registrations', headers: owner.headers });
    expect(list.statusCode).toBe(200);
    const page: Page<RegistrationDto> = list.json();
    const registration = page.items.find((r) => r.id === account!.id)!;
    expect(registration).toMatchObject({ phone: ATTACKER_PHONE, email: null, verifiedChannel: 'phone' });
    expect(registration.verifiedAt).toBeTruthy();
    expect(registration.suggestedMatches.filter((m) => m.customerId === victim.id && m.matchedOn.includes('email'))).toEqual([]);
    for (const match of registration.suggestedMatches) {
      // A name-only match is a hint, never "verified".
      if (!match.matchedOn.includes('phone')) expect(match.verified).toBe(false);
    }

    // The victim's email still asks nothing of the attacker's account.
    outbox.length = 0;
    expect((await client(t).post(REQUEST_CODE, { email: VICTIM_EMAIL })).statusCode).toBe(202);
    expect(outbox).toHaveLength(0);
  });

  it('the real customer can still sign up with their own phone and email after the attack', async () => {
    await jamesCarterCustomer();
    await client(t).post(REGISTER, { name: 'Attacker', phone: ATTACKER_PHONE, email: VICTIM_EMAIL, language: 'en' });
    outbox.length = 0;
    const james = client(t);
    const res = await james.post(REGISTER, { name: 'James Carter', phone: VICTIM_PHONE, email: VICTIM_EMAIL, language: 'en' });
    expect(res.statusCode).toBe(202);
    const account = await userByPhone(VICTIM_PHONE);
    expect(account).toMatchObject({ status: 'pending', phone: VICTIM_PHONE, email: null });
    const code = lastCodeTo(VICTIM_PHONE);
    expect(code).toMatch(/^\d{6}$/);
    expect((await james.post(VERIFY, { phone: VICTIM_PHONE, code })).statusCode).toBe(200);
  });

  it('a new phone plus an email already on another account creates the account on the phone and sends the code (F-client-auth-2)', async () => {
    const maria = await t.customer({ displayName: 'María Rodríguez', phone: '+13055550110', email: 'maria.rodriguez@example.com' });
    const mariaAccount = await t.portalUser(maria.id, { phone: '+13055550110', email: 'maria.rodriguez@example.com' });
    const spouse = client(t);
    const res = await spouse.post(REGISTER, {
      name: 'Luis Rodríguez',
      phone: '+13055550206',
      email: 'maria.rodriguez@example.com',
      language: 'es',
      smsConsent: true,
    });
    expect(res.statusCode).toBe(202);
    const account = await userByPhone('+13055550206');
    expect(account).toMatchObject({ status: 'pending', email: null, smsConsent: true });
    expect(lastCodeTo('+13055550206')).toMatch(/^\d{6}$/);
    // María's account and inbox are untouched.
    expect(messagesTo('maria.rodriguez@example.com')).toHaveLength(0);
    const [maríaRow] = await t.db.select().from(portalUsers).where(eq(portalUsers.id, mariaAccount.id));
    expect(maríaRow!.email).toBe('maria.rodriguez@example.com');
    expect((await spouse.post(VERIFY, { phone: '+13055550206', code: lastCodeTo('+13055550206') })).statusCode).toBe(200);
  });

  it('phone only, email only and both: the code goes to one contact and that contact is the account', async () => {
    await client(t).post(REGISTER, { name: 'Phone Only', phone: '+13055550221', language: 'en' });
    await client(t).post(REGISTER, { name: 'Email Only', email: 'email.only@example.com', language: 'en' });
    await client(t).post(REGISTER, { name: 'Both Given', phone: '+13055550223', email: 'both@example.com', language: 'en' });
    const rows = await t.db.select().from(portalUsers);
    expect(rows.map((r) => [r.name, r.phone, r.email])).toEqual(
      expect.arrayContaining([
        ['Phone Only', '+13055550221', null],
        ['Email Only', null, 'email.only@example.com'],
        ['Both Given', '+13055550223', null],
      ]),
    );
    const both = rows.find((r) => r.name === 'Both Given')!;
    expect(both.signupDetails).toBe('Also gave (not verified) email: both@example.com');
    expect(lastCodeTo('+13055550221')).toMatch(/^\d{6}$/);
    expect(lastCodeTo('email.only@example.com')).toMatch(/^\d{6}$/);
    expect(lastCodeTo('+13055550223')).toMatch(/^\d{6}$/);
    expect(codesTo('both@example.com')).toHaveLength(0);
    // The unverified email of "Both Given" signs nobody in.
    outbox.length = 0;
    await client(t).post(REQUEST_CODE, { email: 'both@example.com' });
    expect(outbox).toHaveLength(0);
  });

  it('a sign-up with a contact that already has an account sends only the plain sign-in code to that account (same 202)', async () => {
    const customer = await t.customer();
    await t.portalUser(customer.id, { phone: VICTIM_PHONE, email: VICTIM_EMAIL, name: 'James Carter' });
    const fresh = await client(t).post(REGISTER, { name: 'New Person', phone: '+13055550240', language: 'en' });
    outbox.length = 0;
    const res = await client(t).post(REGISTER, {
      name: 'ATTACKER TEXT <script>',
      phone: VICTIM_PHONE,
      email: 'attacker@example.com',
      language: 'en',
      signupDetails: 'owned',
    });
    expect(res.statusCode).toBe(fresh.statusCode);
    expect(res.body).toBe(fresh.body);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ key: 'login_code', to: { phone: VICTIM_PHONE } });
    expect(JSON.stringify(outbox[0]!.vars)).not.toContain('ATTACKER');
    expect(await t.db.select().from(portalUsers).where(eq(portalUsers.email, 'attacker@example.com'))).toHaveLength(0);
  });

  it('a pending account created before this change with two contacts answers only through its sign-in phone', async () => {
    await t.portalUser(null, { phone: '+13055550250', email: 'legacy@example.com', name: 'Legacy Pending' });
    await client(t).post(REQUEST_CODE, { email: 'legacy@example.com' });
    expect(outbox).toHaveLength(0);
    await client(t).post(REQUEST_CODE, { phone: '+13055550250' });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.to).toMatchObject({ phone: '+13055550250' });
  });
});

describe('rejected and disabled customers learn it after verifying a code (F-client-auth-3)', () => {
  it('request-code still answers 202 and sends a code; verify answers next=account_closed without a session', async () => {
    const customer = await t.customer();
    await t.portalUser(null, { status: 'rejected', phone: '+13055550260', rejectedReason: 'Not a customer' });
    await t.portalUser(customer.id, { status: 'disabled', phone: '+13055550261' });
    await t.portalUser(customer.id, { status: 'deleted', phone: '+13055550262', deletedAt: new Date() });

    // t.portalUser() opens one helper session per account; verifying a code must not add any.
    const sessionsBefore = (await t.db.select().from(sessions)).length;
    for (const [phone, status] of [
      ['+13055550260', 'rejected'],
      ['+13055550261', 'disabled'],
    ] as const) {
      const c: TestClient = client(t);
      const asked = await c.post(REQUEST_CODE, { phone });
      expect(asked.statusCode).toBe(202);
      expect(asked.json()).toEqual({ ok: true });
      const code = lastCodeTo(phone);
      expect(code).toMatch(/^\d{6}$/);
      const res = await c.post(VERIFY, { phone, code });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ next: 'account_closed', who: expect.objectContaining({ kind: 'portal', status, phone }) });
      expect(res.json().token).toBeUndefined();
      expect(res.cookies.find((k) => k.name === 'ias_session')).toBeUndefined();
      expect(await t.db.select().from(sessions)).toHaveLength(sessionsBefore);
    }
    const refused = await t.db.select().from(auditLog).where(eq(auditLog.action, 'portal.login_refused'));
    expect(refused).toHaveLength(2);

    // Deleted accounts get nothing, and the answer is the same 202.
    outbox.length = 0;
    expect((await client(t).post(REQUEST_CODE, { phone: '+13055550262' })).statusCode).toBe(202);
    expect(outbox).toHaveLength(0);
    expect(await t.db.select().from(otpCodes).where(eq(otpCodes.destination, '+13055550262'))).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Logs
// ---------------------------------------------------------------------------

describe('tokens in URLs never reach the log (F-api-security-2)', () => {
  it('redacts file tokens, QR codes, push tokens, long token-like segments and secret query values', () => {
    expect(redactUrl('/api/v1/files/eyJhbGciOi.abcdefghijklmnop')).toBe('/api/v1/files/[redacted]');
    expect(redactUrl('/api/v1/team/qr/VQJTK4KPYUDW')).toBe('/api/v1/team/qr/[redacted]');
    expect(redactUrl('/api/v1/portal/qr/VQJTK4KPYUDW')).toBe('/api/v1/portal/qr/[redacted]');
    expect(redactUrl('/api/v1/team/push-devices/apns-token-1797443941207')).toBe('/api/v1/team/push-devices/[redacted]');
    expect(redactUrl('/api/v1/team/invoices/5f2b8c1e-7a4d-4e9b-9c1f-2d6e8a0b5c47/pdf?lang=es')).toBe(
      '/api/v1/team/invoices/5f2b8c1e-7a4d-4e9b-9c1f-2d6e8a0b5c47/pdf?lang=es',
    );
    expect(redactUrl('/api/v1/x/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789?token=abc&page=2')).toBe('/api/v1/x/[redacted]?token=[redacted]&page=2');
  });

  it('the running app logs the redacted URL for QR, push-device and file routes', async () => {
    const lines: string[] = [];
    const stream = new PassThrough();
    stream.on('data', (chunk: Buffer) => lines.push(chunk.toString('utf8')));
    const app = await buildApp({ config: { ...t.config, LOG_LEVEL: 'info' }, db: t.db, logStream: stream });
    await app.ready();
    try {
      const tech = await t.staff('technician');
      const token = 'QA-api-security-pushtoken-1797443941207';
      await app.inject({ method: 'POST', url: '/api/v1/team/push-devices', headers: tech.headers, payload: { platform: 'ios', token } });
      await app.inject({ method: 'DELETE', url: `/api/v1/team/push-devices/${token}`, headers: tech.headers });
      await app.inject({ method: 'GET', url: '/api/v1/team/qr/VQJTK4KPYUDW', headers: tech.headers });
      await app.inject({ method: 'GET', url: '/api/v1/files/eyJhbGciOiJIUzI1NiJ9.abcdefghijklmnopqrstuvwxyz' });
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      await app.close();
    }
    const text = lines.join('');
    expect(text).toContain('"url":"/api/v1/team/push-devices/[redacted]"');
    expect(text).toContain('"url":"/api/v1/team/qr/[redacted]"');
    expect(text).not.toContain('QA-api-security-pushtoken');
    expect(text).not.toContain('VQJTK4KPYUDW');
    expect(text).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    // Record ids stay readable (the url of the push-devices POST has none; the request line is still logged).
    expect(text).toContain('"url":"/api/v1/team/push-devices"');
  });
});

// ---------------------------------------------------------------------------
// Idempotency-Key
// ---------------------------------------------------------------------------

describe('Idempotency-Key on money POSTs (F-api-security-3)', () => {
  async function invoiceFor(totalCents = 25000) {
    const customer = await t.customer();
    const invoice = await createInvoice(t.db, { customerId: customer.id, propertyId: customer.propertyId, totalCents });
    return { customer, invoice };
  }
  const post = (actor: TestActor, url: string, payload: object, key?: string) =>
    t.app.inject({ method: 'POST', url, headers: { ...actor.headers, ...(key ? { 'idempotency-key': key } : {}) }, payload });

  it('a repeated cash payment with the same key records once and replays the first answer', async () => {
    const dispatcher = await t.staff('dispatcher');
    const { invoice } = await invoiceFor();
    const url = `/api/v1/team/invoices/${invoice.id}/payments/offline`;
    const body = { method: 'cash', amountCents: 10000 };
    const first = await post(dispatcher, url, body, 'tap-1');
    expect(first.statusCode).toBe(201);
    const again = await post(dispatcher, url, body, 'tap-1');
    expect(again.statusCode).toBe(201);
    expect(again.headers['idempotency-replayed']).toBe('true');
    expect(again.json()).toEqual(first.json());
    expect(await t.db.select().from(payments)).toHaveLength(1);

    // Same key, different request: refused instead of replayed.
    const other = await post(dispatcher, url, { method: 'cash', amountCents: 5000 }, 'tap-1');
    expect(other.statusCode).toBe(409);
    expect(other.json().error.message).toMatch(/different request/);
    // The key is per session: another staff member's identical key is a new request.
    const owner = await t.staff('owner');
    expect((await post(owner, url, body, 'tap-1')).statusCode).toBe(201);
    expect(await t.db.select().from(payments)).toHaveLength(2);
    // Without a key every request counts (unchanged behaviour).
    expect((await post(dispatcher, url, { method: 'cash', amountCents: 1000 })).statusCode).toBe(201);
    expect((await post(dispatcher, url, { method: 'cash', amountCents: 1000 })).statusCode).toBe(201);
    expect(await t.db.select().from(payments)).toHaveLength(4);
    expect((await post(dispatcher, url, body, 'bad key with spaces')).statusCode).toBe(400);
  });

  it('refunds and estimate sends replay too, and error answers are replayed as well', async () => {
    const owner = await t.staff('owner');
    const { invoice } = await invoiceFor();
    const paid = await post(owner, `/api/v1/team/invoices/${invoice.id}/payments/offline`, { method: 'cash', amountCents: 25000 });
    const paymentId = paid.json().id as string;
    const refundUrl = `/api/v1/team/payments/${paymentId}/refund`;
    const r1 = await post(owner, refundUrl, { amountCents: 5000 }, 'refund-1');
    expect(r1.statusCode).toBe(200);
    const r2 = await post(owner, refundUrl, { amountCents: 5000 }, 'refund-1');
    expect(r2.headers['idempotency-replayed']).toBe('true');
    expect(r2.json()).toEqual(r1.json());
    const [row] = await t.db.select().from(payments).where(eq(payments.id, paymentId));
    expect(row!.refundedCents).toBe(5000);

    // A 400 (too much) is remembered for the key, so a retry does not get a different story.
    const bad1 = await post(owner, refundUrl, { amountCents: 99999 }, 'refund-2');
    const bad2 = await post(owner, refundUrl, { amountCents: 99999 }, 'refund-2');
    expect(bad1.statusCode).toBe(400);
    expect(bad2.statusCode).toBe(400);
    expect(bad2.headers['idempotency-replayed']).toBe('true');

    const customer = await t.customer();
    await seedPriceBook(t.db);
    const job = await createJob(t.db, { customerId: customer.id, propertyId: customer.propertyId, technicianIds: [] });
    const [item] = await t.db.select({ id: priceBookItems.id }).from(priceBookItems).where(eq(priceBookItems.code, 'CAP-DUAL'));
    const estimate = (await post(owner, '/api/v1/team/estimates', { jobId: job.id, title: 'Repair' })).json();
    await post(owner, `/api/v1/team/estimates/${estimate.id}/options/${estimate.options[0].id}/lines`, { priceBookItemId: item!.id });
    outbox.length = 0;
    const s1 = await post(owner, `/api/v1/team/estimates/${estimate.id}/send`, {}, 'send-1');
    const s2 = await post(owner, `/api/v1/team/estimates/${estimate.id}/send`, {}, 'send-1');
    expect(s1.statusCode).toBe(200);
    expect(s2.headers['idempotency-replayed']).toBe('true');
    expect(outbox.filter((m) => m.key === 'estimate_sent')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Estimate line audits
// ---------------------------------------------------------------------------

describe('price overrides and discounts on estimate lines are audited (F-api-security-4)', () => {
  it('records who changed which price, with the price book value and the new one', async () => {
    const tech = await t.staff('technician');
    const customer = await t.customer();
    await seedPriceBook(t.db);
    const job = await createJob(t.db, { customerId: customer.id, propertyId: customer.propertyId, technicianIds: [tech.id] });
    const [item] = await t.db.select().from(priceBookItems).where(eq(priceBookItems.code, 'CAP-DUAL'));
    const estimate = (
      await t.app.inject({ method: 'POST', url: '/api/v1/team/estimates', headers: tech.headers, payload: { jobId: job.id, title: 'Repair' } })
    ).json();
    const optionId = estimate.options[0].id as string;
    const linesUrl = `/api/v1/team/estimates/${estimate.id}/options/${optionId}/lines`;
    const overridden = await t.app.inject({
      method: 'POST',
      url: linesUrl,
      headers: tech.headers,
      payload: { priceBookItemId: item!.id, unitPriceCents: 100 },
    });
    expect(overridden.statusCode).toBe(201);
    const discount = await t.app.inject({
      method: 'POST',
      url: linesUrl,
      headers: tech.headers,
      payload: { kind: 'discount', description: 'Friend price', unitPriceCents: 499900 },
    });
    expect(discount.statusCode).toBe(201);
    // Adding at the price book price leaves no override entry.
    await t.app.inject({ method: 'POST', url: linesUrl, headers: tech.headers, payload: { priceBookItemId: item!.id } });

    const entries = await t.db.select().from(auditLog).where(eq(auditLog.entityId, estimate.id));
    const override = entries.find((e) => e.action === 'estimate.line_price_overridden');
    expect(override).toBeDefined();
    expect(override).toMatchObject({ actorType: 'staff', actorId: tech.id });
    expect(override!.metadata).toMatchObject({
      optionId,
      priceBookItemId: item!.id,
      itemCode: 'CAP-DUAL',
      listPriceCents: item!.unitPriceCents,
      unitPriceCents: 100,
    });
    const added = entries.find((e) => e.action === 'estimate.discount_added');
    expect(added!.metadata).toMatchObject({ description: 'Friend price', unitPriceCents: 499900, amountCents: 499900 });
    expect(entries.filter((e) => e.action === 'estimate.line_price_overridden')).toHaveLength(1);

    // Changing a price later is audited with the old and new values.
    const lines = await t.db.select().from(estimateLines).where(eq(estimateLines.optionId, optionId));
    const booked = lines.find((l) => l.unitPriceCents === item!.unitPriceCents)!;
    const patched = await t.app.inject({
      method: 'PATCH',
      url: `/api/v1/team/estimates/${estimate.id}/lines/${booked.id}`,
      headers: tech.headers,
      payload: { unitPriceCents: 1 },
    });
    expect(patched.statusCode).toBe(200);
    const changed = (await t.db.select().from(auditLog).where(eq(auditLog.action, 'estimate.line_price_changed')))[0]!;
    expect(changed.metadata).toMatchObject({
      lineId: booked.id,
      itemCode: 'CAP-DUAL',
      listPriceCents: item!.unitPriceCents,
      fromUnitPriceCents: item!.unitPriceCents,
      toUnitPriceCents: 1,
    });
  });
});

// ---------------------------------------------------------------------------
// Configuration, CSV, Stripe cleanup, lockout
// ---------------------------------------------------------------------------

describe('HOST default (F-api-security-5) and demo switches', () => {
  const base = () => ({
    DATABASE_URL: 'postgres://ias:secret@127.0.0.1:5432/ias',
    APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    APP_HMAC_KEY: randomBytes(32).toString('base64'),
  });
  const production = () => ({
    ...base(),
    NODE_ENV: 'production',
    STRIPE_SECRET_KEY: 'sk_live_x',
    STRIPE_WEBHOOK_SECRET: 'whsec_x',
    SMS_PROVIDER: 'twilio',
    EMAIL_PROVIDER: 'smtp',
    STORAGE_DRIVER: 's3',
    CORS_ORIGINS: 'https://app.iasflorida.com,https://team.iasflorida.com,capacitor://localhost,https://localhost',
    PUBLIC_CLIENT_APP_URL: 'https://app.iasflorida.com',
    PUBLIC_TEAM_APP_URL: 'https://team.iasflorida.com',
  });

  it('listens on the loopback interface outside production unless HOST is set', () => {
    expect(loadConfig(base()).HOST).toBe('127.0.0.1');
    expect(loadConfig({ ...base(), NODE_ENV: 'test' }).HOST).toBe('127.0.0.1');
    expect(loadConfig({ ...base(), HOST: '0.0.0.0' }).HOST).toBe('0.0.0.0');
    expect(loadConfig(production()).HOST).toBe('0.0.0.0');
    expect(loadConfig({ ...production(), HOST: '10.0.0.5' }).HOST).toBe('10.0.0.5');
  });

  it('refuses the demo switches unless NODE_ENV is development or test', () => {
    expect(() => loadConfig({ ...production(), DEMO_SIGN_IN_WITHOUT_CODE: 'true' })).toThrow(/DEMO_SIGN_IN_WITHOUT_CODE/);
    expect(() => loadConfig({ ...production(), MFA_ENFORCED: 'false' })).toThrow(/MFA_ENFORCED/);
    expect(loadConfig({ ...base(), DEMO_SIGN_IN_WITHOUT_CODE: 'true' }).DEMO_SIGN_IN_WITHOUT_CODE).toBe(true);
    expect(loadConfig({ ...base(), NODE_ENV: 'test', MFA_ENFORCED: 'false' }).MFA_ENFORCED).toBe(false);
  });
});

describe('CSV exports keep phone numbers readable (F-api-security-6)', () => {
  it('escapes real formula triggers but not phones or signed numbers', () => {
    expect(escapeFormula('=1+1')).toBe("'=1+1");
    expect(escapeFormula('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeFormula('-2+3')).toBe("'-2+3");
    expect(escapeFormula('+cmd|calc')).toBe("'+cmd|calc");
    expect(escapeFormula('+13055551234')).toBe('+13055551234');
    expect(escapeFormula('+1 (305) 555-0110')).toBe('+1 (305) 555-0110');
    expect(escapeFormula('-12.50')).toBe('-12.50');
    expect(escapeFormula('=2+2 QA Tester')).toBe("'=2+2 QA Tester");
  });

  it('formats customer phones for people in the customers export', async () => {
    const customer = await t.customer({ phone: '+13055550292', displayName: '=2+2 Tester' });
    const [row] = await t.db.select().from(customers).where(eq(customers.id, customer.id));
    const table = customersCsv([{ customer: row!, property: null, propertyCount: 0 }]);
    const csv = toCsv(table.header, table.rows, { timeZone: 'America/New_York' });
    expect(csv).toContain('(305) 555-0292');
    expect(csv).not.toContain("'+1305");
    expect(csv).toContain("'=2+2 Tester");
  });
});

describe('deleting a customer deletes its Stripe customer and cards (F-database-14)', () => {
  it('detaches the saved methods, deletes the Stripe customer and tolerates Stripe errors', async () => {
    const owner = await t.staff('owner');
    const customer = await t.customer({ stripeCustomerId: 'cus_fake_deleteme' });
    const method = await saveMethod(t.db, fake, customer.id);
    const res = await t.app.inject({ method: 'DELETE', url: `/api/v1/team/customers/${customer.id}`, headers: owner.headers });
    expect(res.statusCode).toBe(204);
    expect(fake.callsTo('paymentMethods.detach').map((c) => (c.params as { id: string }).id)).toEqual([method.stripePaymentMethodId]);
    expect(fake.callsTo('customers.del').map((c) => (c.params as { id: string }).id)).toEqual(['cus_fake_deleteme']);
    const [audit] = await t.db.select().from(auditLog).where(and(eq(auditLog.action, 'customer.deleted'), eq(auditLog.entityId, customer.id)));
    expect(audit!.metadata).toMatchObject({ stripeCustomerId: 'cus_fake_deleteme', savedPaymentMethods: 1 });

    // Stripe down: the customer is still deleted here, the error is only logged.
    const second = await t.customer({ stripeCustomerId: 'cus_fake_broken' });
    fake.failNext.set('customers.del', new Error('stripe is down'));
    const again = await t.app.inject({ method: 'DELETE', url: `/api/v1/team/customers/${second.id}`, headers: owner.headers });
    expect(again.statusCode).toBe(204);
    expect(await t.db.select().from(customers).where(eq(customers.id, second.id))).toEqual([]);

    // Without a Stripe customer nothing is called.
    fake.reset();
    const third = await t.customer();
    await t.app.inject({ method: 'DELETE', url: `/api/v1/team/customers/${third.id}`, headers: owner.headers });
    expect(fake.calls).toHaveLength(0);
  });
});

describe('the attempt that locks a staff account answers "locked" (F-team-office-a-2)', () => {
  it('5th wrong password: 429 with the time left; unknown emails behave the same', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const attacker = client(t);
    for (let i = 0; i < 4; i++) {
      expect((await attacker.post('/api/v1/auth/staff/login', { email: tech.email, password: `guess ${i}` })).statusCode).toBe(401);
    }
    const fifth = await attacker.post('/api/v1/auth/staff/login', { email: tech.email, password: 'guess 4' });
    expect(fifth.statusCode).toBe(429);
    expect(fifth.json().error).toMatchObject({ code: 'rate_limited' });
    expect(fifth.json().error.message).toMatch(/15 minutes/);
    const locked = await client(t).post('/api/v1/auth/staff/login', { email: tech.email, password: tech.password });
    expect(locked.statusCode).toBe(429);

    const ghost = client(t);
    const shapes: number[] = [];
    for (let i = 0; i < 6; i++) {
      shapes.push((await ghost.post('/api/v1/auth/staff/login', { email: 'ghost@iasflorida.com', password: `guess ${i}` })).statusCode);
    }
    expect(shapes).toEqual([401, 401, 401, 401, 429, 429]);
  });
});
