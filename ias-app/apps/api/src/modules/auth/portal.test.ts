import type * as NotificationsServiceModule from '../notifications/service';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotifyInput } from '../notifications/service';
import { buildApp } from '../../app';
import { auditLog, customers, otpCodes, portalUsers, pushDevices, sessions } from '../../db/schema';
import { hmacHex, sha256Hex } from '../../lib/crypto';
import { portalOf, requirePortal } from '../../plugins/auth';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { client, errorShape, type TestClient } from './test-support';

const outbox = vi.hoisted(() => [] as NotifyInput[]);
vi.mock('../notifications/service', async (importOriginal) => ({
  ...(await importOriginal<typeof NotificationsServiceModule>()),
  notify: vi.fn(async (_db: unknown, input: NotifyInput) => {
    outbox.push(input);
  }),
}));

let t: TestContext;
/** Same database and config, plus one route guarded by requirePortal(). */
let probeApp: FastifyInstance;
beforeAll(async () => {
  process.env.AUTH_RESPONSE_FLOOR_MS = '0';
  t = await setupTestApp();
  probeApp = await buildApp({ config: t.config, db: t.db, logger: false });
  probeApp.get('/api/v1/portal/__probe', { preHandler: requirePortal() }, async (request) => ({
    customerId: portalOf(request).customerId,
  }));
  await probeApp.ready();
});
beforeEach(async () => {
  outbox.length = 0;
  await t.reset();
});
afterAll(async () => {
  await probeApp.close();
  await t.close();
});

const REQUEST_CODE = '/api/v1/auth/portal/request-code';
const VERIFY = '/api/v1/auth/portal/verify-code';
const REGISTER = '/api/v1/auth/portal/register';
const ACCOUNT = '/api/v1/auth/portal/account';

const lastCode = () => {
  const message = [...outbox].reverse().find((m) => m.key === 'login_code');
  return message ? String(message.vars.code) : undefined;
};

async function probe(c: TestClient) {
  return probeApp.inject({
    method: 'GET',
    url: '/api/v1/portal/__probe',
    ...(c.token ? { headers: { authorization: `Bearer ${c.token}` } } : {}),
    ...(c.cookie ? { cookies: { ias_session: c.cookie } } : {}),
  });
}

async function activeCustomerUser(overrides: Partial<typeof portalUsers.$inferInsert> = {}) {
  const customer = await t.customer();
  const user = await t.portalUser(customer.id, {
    phone: '+13055550101',
    email: 'pat@example.com',
    ...overrides,
  });
  return { customer, user };
}

describe('POST /auth/portal/request-code', () => {
  it('texts a 6-digit code to a known phone and stores only an HMAC of it', async () => {
    const { user } = await activeCustomerUser({ language: 'es' });
    const res = await client(t).post(REQUEST_CODE, { phone: '(305) 555-0101' });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ ok: true });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      key: 'login_code',
      to: { phone: '+13055550101', language: 'es' },
      channels: ['sms'],
    });
    const code = lastCode()!;
    expect(code).toMatch(/^\d{6}$/);
    const [row] = await t.db
      .select()
      .from(otpCodes)
      .where(eq(otpCodes.destination, '+13055550101'));
    expect(row!.codeHash).toBe(hmacHex(t.config.APP_HMAC_KEY, `portal-otp:+13055550101:${code}`));
    expect(JSON.stringify(row)).not.toContain(`"${code}"`);
    const minutes = (row!.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(9.9);
    expect(minutes).toBeLessThanOrEqual(10);
    const audit = await t.db.select().from(auditLog).where(eq(auditLog.action, 'portal.code_sent'));
    expect(audit[0]!.entityId).toBe(user.id);
    expect(JSON.stringify(audit)).not.toContain(code);
  });

  it('emails the code when asked by email', async () => {
    await activeCustomerUser();
    const res = await client(t).post(REQUEST_CODE, { email: ' PAT@example.com ' });
    expect(res.statusCode).toBe(202);
    expect(outbox[0]).toMatchObject({
      key: 'login_code',
      to: { email: 'pat@example.com' },
      channels: ['email'],
    });
  });

  it('answers exactly the same for unknown, rejected, disabled and deleted accounts; unknown and deleted get nothing', async () => {
    await activeCustomerUser();
    await t.portalUser(null, { status: 'rejected', phone: '+13055550102' });
    await t.portalUser(null, { status: 'disabled', phone: '+13055550103' });
    await t.portalUser(null, { status: 'deleted', phone: '+13055550104', deletedAt: new Date() });
    const known = await client(t).post(REQUEST_CODE, { phone: '+13055550101' });
    outbox.length = 0;
    for (const phone of ['+13055559999', '+13055550102', '+13055550103', '+13055550104']) {
      const res = await client(t).post(REQUEST_CODE, { phone });
      expect(res.statusCode).toBe(known.statusCode);
      expect(res.body).toBe(known.body);
    }
    // Rejected and disabled accounts do get a code (to be told the account is closed after verifying it).
    expect(outbox.map((m) => m.to?.phone).sort()).toEqual(['+13055550102', '+13055550103']);
    expect(
      await t.db.select().from(otpCodes).where(eq(otpCodes.destination, '+13055559999')),
    ).toHaveLength(0);
  });

  it('sends at most 5 codes per destination per hour (still 202)', async () => {
    await activeCustomerUser();
    for (let i = 0; i < 7; i++) {
      expect((await client(t).post(REQUEST_CODE, { phone: '+13055550101' })).statusCode).toBe(202);
    }
    expect(outbox).toHaveLength(5);
    const throttled = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'portal.code_throttled'));
    expect(throttled).toHaveLength(2);
  });

  it('wants exactly one of phone or email', async () => {
    expect((await client(t).post(REQUEST_CODE, {})).statusCode).toBe(400);
    expect(
      (await client(t).post(REQUEST_CODE, { phone: '+13055550101', email: 'a@b.com' })).statusCode,
    ).toBe(400);
    expect((await client(t).post(REQUEST_CODE, { phone: '123' })).json().error.code).toBe(
      'validation_failed',
    );
  });

  it('enforces a minimum response time so database work does not reveal accounts', async () => {
    process.env.AUTH_RESPONSE_FLOOR_MS = '250';
    const slow = await setupTestApp();
    process.env.AUTH_RESPONSE_FLOOR_MS = '0';
    try {
      const started = performance.now();
      const res = await client(slow).post(REQUEST_CODE, { phone: '+13055559999' });
      expect(res.statusCode).toBe(202);
      expect(performance.now() - started).toBeGreaterThanOrEqual(245);
    } finally {
      await slow.close();
    }
  });
});

describe('POST /auth/portal/verify-code', () => {
  it('signs an approved customer in (web cookie) and portal routes work', async () => {
    const { customer, user } = await activeCustomerUser();
    const web = client(t);
    await web.post(REQUEST_CODE, { phone: '+13055550101' });
    const res = await web.post(VERIFY, { phone: '+13055550101', code: lastCode() });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.token).toBeUndefined();
    expect(body).toMatchObject({
      next: 'done',
      who: { kind: 'portal', id: user.id, status: 'active', customerId: customer.id },
    });
    expect(web.cookie).toBeDefined();
    const [row] = await t.db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, sha256Hex(web.cookie!)));
    expect(row).toMatchObject({ subjectType: 'portal', subjectId: user.id, platform: 'web' });
    expect((row!.expiresAt.getTime() - Date.now()) / 86_400_000).toBeGreaterThan(29.9);
    expect((await probe(web)).json()).toEqual({ customerId: customer.id });
    const me = await web.get('/api/v1/auth/me');
    expect(me.json()).toMatchObject({ who: { kind: 'portal', id: user.id }, next: 'done' });
  });

  it('gives the native client app a 180-day bearer token', async () => {
    await activeCustomerUser();
    const phone = client(t, { platform: 'android' });
    await phone.post(REQUEST_CODE, { email: 'pat@example.com' });
    const res = await phone.post(VERIFY, { email: 'pat@example.com', code: lastCode() });
    expect(res.statusCode).toBe(200);
    expect(res.json().token).toBeTruthy();
    expect(res.cookies).toHaveLength(0);
    expect((new Date(res.json().expiresAt).getTime() - Date.now()) / 86_400_000).toBeGreaterThan(
      179.9,
    );
    expect((await probe(phone)).statusCode).toBe(200);
  });

  it('refuses wrong codes, and kills the code after 5 attempts', async () => {
    await activeCustomerUser();
    await client(t).post(REQUEST_CODE, { phone: '+13055550101' });
    const code = lastCode()!;
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
    const attacker = client(t);
    for (let i = 0; i < 5; i++) {
      const res = await attacker.post(VERIFY, { phone: '+13055550101', code: wrong });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.fields.code).toBeDefined();
    }
    const late = await client(t).post(VERIFY, { phone: '+13055550101', code });
    expect(late.statusCode).toBe(400);
  });

  it('counts parallel guesses against the same 5-attempt budget', async () => {
    await activeCustomerUser();
    await client(t).post(REQUEST_CODE, { phone: '+13055550101' });
    const code = lastCode()!;
    const guesses = Array.from({ length: 12 }, (_, i) =>
      String((Number(code) + 1 + i) % 1_000_000).padStart(6, '0'),
    );
    await Promise.all(
      guesses.map((g) => client(t).post(VERIFY, { phone: '+13055550101', code: g })),
    );
    const [row] = await t.db
      .select()
      .from(otpCodes)
      .where(eq(otpCodes.destination, '+13055550101'));
    expect(row!.attempts).toBe(5);
  });

  it('refuses expired codes', async () => {
    await activeCustomerUser();
    await client(t).post(REQUEST_CODE, { phone: '+13055550101' });
    await t.db.update(otpCodes).set({ expiresAt: new Date(Date.now() - 1000) });
    expect(
      (await client(t).post(VERIFY, { phone: '+13055550101', code: lastCode() })).statusCode,
    ).toBe(400);
  });

  it('only accepts the newest code, and each code once', async () => {
    await activeCustomerUser();
    await client(t).post(REQUEST_CODE, { phone: '+13055550101' });
    const first = lastCode()!;
    await client(t).post(REQUEST_CODE, { phone: '+13055550101' });
    const second = lastCode()!;
    if (first !== second)
      expect(
        (await client(t).post(VERIFY, { phone: '+13055550101', code: first })).statusCode,
      ).toBe(400);
    expect((await client(t).post(VERIFY, { phone: '+13055550101', code: second })).statusCode).toBe(
      200,
    );
    expect((await client(t).post(VERIFY, { phone: '+13055550101', code: second })).statusCode).toBe(
      400,
    );
  });

  it('binds the code to the destination it was sent to', async () => {
    await activeCustomerUser();
    await t.portalUser((await t.customer()).id, {
      phone: '+13055550199',
      email: 'other@example.com',
    });
    await client(t).post(REQUEST_CODE, { phone: '+13055550101' });
    const code = lastCode()!;
    expect((await client(t).post(VERIFY, { phone: '+13055550199', code })).statusCode).toBe(400);
    expect((await client(t).post(VERIFY, { email: 'pat@example.com', code })).statusCode).toBe(400);
  });

  it('gives the same answer for an unknown destination', async () => {
    await activeCustomerUser();
    await client(t).post(REQUEST_CODE, { phone: '+13055550101' });
    const code = lastCode()!;
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
    const known = errorShape(await client(t).post(VERIFY, { phone: '+13055550101', code: wrong }));
    const unknown = errorShape(
      await client(t).post(VERIFY, { phone: '+13055559999', code: wrong }),
    );
    expect(unknown).toEqual(known);
  });
});

describe('POST /auth/portal/register', () => {
  it('creates a pending account with consent records; the person signs in but waits for approval', async () => {
    const web = client(t);
    const res = await web.post(REGISTER, {
      name: 'Carmen Díaz',
      phone: '786-555-0142',
      email: 'carmen@example.com',
      language: 'es',
      smsConsent: true,
      signupDetails: '123 Coral Way, Miami',
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ ok: true });
    const [user] = await t.db
      .select()
      .from(portalUsers)
      .where(eq(portalUsers.phone, '+17865550142'));
    // The code went to the phone, so the phone is the account's only sign-in contact; the email is
    // kept for the office as information until the customer verifies it.
    expect(user).toMatchObject({
      status: 'pending',
      customerId: null,
      name: 'Carmen Díaz',
      email: null,
      language: 'es',
      smsConsent: true,
      smsConsentSource: 'client_app',
      signupDetails: '123 Coral Way, Miami\nAlso gave (not verified) email: carmen@example.com',
    });
    expect(user!.smsConsentAt).not.toBeNull();
    const consent = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'consent.sms_granted'));
    expect(consent[0]).toMatchObject({ actorType: 'customer', actorId: user!.id });
    expect(consent[0]!.metadata).toMatchObject({ source: 'client_app', phone: '+17865550142' });
    expect(outbox[0]).toMatchObject({
      key: 'login_code',
      to: { phone: '+17865550142', language: 'es' },
      channels: ['sms'],
    });

    const verified = await web.post(VERIFY, { phone: '+17865550142', code: lastCode() });
    expect(verified.statusCode).toBe(200);
    expect(verified.json()).toMatchObject({
      next: 'awaiting_approval',
      who: { status: 'pending', customerId: null },
    });
    const blocked = await probe(web);
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error.message).toMatch(/approval/);
    expect((await web.get('/api/v1/auth/me')).json().next).toBe('awaiting_approval');
    // The registration is confirmed to the person once the contact is verified.
    expect(outbox.find((m) => m.key === 'registration_received')).toMatchObject({
      portalUserId: user!.id,
    });

    // Once the office approves and links a customer, the same session works.
    const customer = await t.customer();
    await t.db
      .update(portalUsers)
      .set({ status: 'active', customerId: customer.id })
      .where(eq(portalUsers.id, user!.id));
    expect((await probe(web)).statusCode).toBe(200);
  });

  it('does not record consent without a phone, or when not given', async () => {
    await client(t).post(REGISTER, {
      name: 'Email Only',
      email: 'eo@example.com',
      language: 'en',
      smsConsent: true,
    });
    await client(t).post(REGISTER, {
      name: 'No Consent',
      phone: '+13055550177',
      language: 'en',
      smsConsent: false,
    });
    const users = await t.db.select().from(portalUsers);
    expect(users).toHaveLength(2);
    for (const u of users) expect(u).toMatchObject({ smsConsent: false, smsConsentAt: null });
    expect(
      await t.db.select().from(auditLog).where(eq(auditLog.action, 'consent.sms_granted')),
    ).toHaveLength(0);
  });

  it('with a phone that already has an account: changes nothing, sends a sign-in code, same answer', async () => {
    const { user } = await activeCustomerUser();
    const fresh = await client(t).post(REGISTER, {
      name: 'Brand New',
      phone: '+13055550111',
      language: 'en',
      smsConsent: false,
    });
    outbox.length = 0;
    const res = await client(t).post(REGISTER, {
      name: 'Attacker Name',
      phone: '+13055550101',
      email: 'attacker@example.com',
      language: 'en',
      smsConsent: true,
      signupDetails: 'overwrite me',
    });
    expect(res.statusCode).toBe(fresh.statusCode);
    expect(res.body).toBe(fresh.body);
    const [after] = await t.db.select().from(portalUsers).where(eq(portalUsers.id, user.id));
    expect(after).toMatchObject({ email: 'pat@example.com', status: 'active', smsConsent: false });
    expect(after!.name).not.toBe('Attacker Name');
    expect(after!.signupDetails).toBeNull();
    expect(
      await t.db.select().from(portalUsers).where(eq(portalUsers.email, 'attacker@example.com')),
    ).toHaveLength(0);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ key: 'login_code', to: { phone: '+13055550101' } });
  });

  it('validates the form', async () => {
    const none = await client(t).post(REGISTER, {
      name: 'No Contact',
      language: 'en',
      smsConsent: false,
    });
    expect(none.statusCode).toBe(400);
    const long = await client(t).post(REGISTER, {
      name: 'Too Long',
      phone: '+13055550188',
      language: 'en',
      signupDetails: 'x'.repeat(501),
    });
    expect(long.statusCode).toBe(400);
    expect(long.json().error.fields.signupDetails).toBeDefined();
    const lang = await client(t).post(REGISTER, {
      name: 'Bad Lang',
      phone: '+13055550188',
      language: 'fr',
    });
    expect(lang.statusCode).toBe(400);
    expect(await t.db.select().from(portalUsers)).toHaveLength(0);
  });

  it('two parallel sign-ups with the same phone create one account and never error', async () => {
    const body = { name: 'Twin', phone: '+13055550133', language: 'en', smsConsent: false };
    const results = await Promise.all([
      client(t).post(REGISTER, body),
      client(t).post(REGISTER, body),
    ]);
    expect(results.map((r) => r.statusCode)).toEqual([202, 202]);
    expect(await t.db.select().from(portalUsers)).toHaveLength(1);
  });
});

describe('DELETE /auth/portal/account', () => {
  it('anonymizes the account, ends every session, removes push devices and keeps business records', async () => {
    const { customer, user } = await activeCustomerUser({
      language: 'es',
      signupDetails: 'Casa',
      smsConsent: true,
      smsConsentAt: new Date(),
    });
    await t.db
      .insert(pushDevices)
      .values({
        subjectType: 'portal',
        subjectId: user.id,
        platform: 'ios',
        token: 'apns-token-1',
      });
    const web = client(t);
    await web.post(REQUEST_CODE, { phone: '+13055550101' });
    await web.post(VERIFY, { phone: '+13055550101', code: lastCode() });
    const phone = client(t, { platform: 'ios' });
    phone.token = user.token;

    const res = await web.del(ACCOUNT);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ deleted: true });
    expect(res.json().message).toMatch(/eliminada/);
    expect(web.cookie).toBeUndefined();

    const [after] = await t.db.select().from(portalUsers).where(eq(portalUsers.id, user.id));
    expect(after).toMatchObject({
      status: 'deleted',
      name: 'Deleted user',
      phone: null,
      email: null,
      signupDetails: null,
      smsConsent: false,
      customerId: customer.id,
    });
    expect(after!.deletedAt).not.toBeNull();
    const live = await t.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.subjectId, user.id)));
    for (const s of live) expect(s.revokedAt).not.toBeNull();
    expect((await phone.get('/api/v1/auth/me')).statusCode).toBe(401);
    expect(await t.db.select().from(pushDevices)).toHaveLength(0);
    // The customer record (and its jobs and invoices) stays.
    expect(await t.db.select().from(customers).where(eq(customers.id, customer.id))).toHaveLength(
      1,
    );
    const audit = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'portal.account_deleted'));
    expect(audit[0]).toMatchObject({ actorType: 'customer', actorId: user.id, entityId: user.id });

    // No more codes for the old phone; it can be used to register again.
    outbox.length = 0;
    await client(t).post(REQUEST_CODE, { phone: '+13055550101' });
    expect(outbox).toHaveLength(0);
    await client(t).post(REGISTER, {
      name: 'Pat Again',
      phone: '+13055550101',
      language: 'en',
      smsConsent: false,
    });
    const again = await t.db
      .select()
      .from(portalUsers)
      .where(eq(portalUsers.phone, '+13055550101'));
    expect(again).toHaveLength(1);
    expect(again[0]!.status).toBe('pending');
  });

  it('works for pending accounts too, in English by default', async () => {
    const pending = await t.portalUser(null);
    const res = await t.app.inject({
      method: 'DELETE',
      url: ACCOUNT,
      headers: { authorization: `Bearer ${pending.token}`, 'x-requested-with': 'ias-app' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().message).toMatch(/deleted/);
  });

  it('needs a customer session and the CSRF header for cookies', async () => {
    expect((await client(t).del(ACCOUNT)).statusCode).toBe(401);
    const staff = await t.staff('owner');
    const asStaff = await t.app.inject({
      method: 'DELETE',
      url: ACCOUNT,
      headers: { authorization: `Bearer ${staff.token}`, 'x-requested-with': 'ias-app' },
    });
    expect(asStaff.statusCode).toBe(401);

    await activeCustomerUser();
    const web = client(t);
    await web.post(REQUEST_CODE, { phone: '+13055550101' });
    await web.post(VERIFY, { phone: '+13055550101', code: lastCode() });
    const csrf = await t.app.inject({
      method: 'DELETE',
      url: ACCOUNT,
      cookies: { ias_session: web.cookie! },
    });
    expect(csrf.statusCode).toBe(403);
    expect((await t.db.select().from(portalUsers))[0]!.status).toBe('active');
  });

  it('keeps staff sessions away from the portal guard', async () => {
    const staff = await t.staff('owner');
    const res = await probeApp.inject({
      method: 'GET',
      url: '/api/v1/portal/__probe',
      headers: { authorization: `Bearer ${staff.token}` },
    });
    expect(res.statusCode).toBe(401);
  });
});
