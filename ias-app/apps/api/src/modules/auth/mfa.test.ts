import type * as NotificationsServiceModule from '../notifications/service';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotifyInput } from '../notifications/service';
import { auditLog, sessions, staffUsers } from '../../db/schema';
import { decrypt, sha256Hex } from '../../lib/crypto';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import {
  client,
  codeForStep,
  currentStep,
  staffRow,
  staffWithPassword,
  type TestClient,
} from './test-support';

const outbox = vi.hoisted(() => [] as NotifyInput[]);
vi.mock('../notifications/service', async (importOriginal) => ({
  ...(await importOriginal<typeof NotificationsServiceModule>()),
  notify: vi.fn(async (_db: unknown, input: NotifyInput) => {
    outbox.push(input);
  }),
}));

let t: TestContext;
beforeAll(async () => {
  process.env.AUTH_RESPONSE_FLOOR_MS = '0';
  t = await setupTestApp();
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

const LOGIN = '/api/v1/auth/staff/login';
const SETUP = '/api/v1/auth/staff/mfa/setup';
const ENABLE = '/api/v1/auth/staff/mfa/enable';
const VERIFY = '/api/v1/auth/staff/mfa/verify';
const RECOVERY = '/api/v1/auth/staff/mfa/recovery-codes';

async function login(c: TestClient, person: { email: string; password: string }) {
  const res = await c.post(LOGIN, { email: person.email, password: person.password });
  expect(res.statusCode).toBe(200);
  return res.json();
}

/** Signs in and enrolls the authenticator; returns the secret and recovery codes. */
async function enroll(person: { email: string; password: string }, c: TestClient = client(t)) {
  await login(c, person);
  const setup = await c.post(SETUP);
  expect(setup.statusCode).toBe(200);
  const { secret } = setup.json();
  const step = currentStep();
  const enabled = await c.post(ENABLE, { code: codeForStep(secret, step) });
  expect(enabled.statusCode).toBe(200);
  return {
    secret: secret as string,
    recoveryCodes: enabled.json().recoveryCodes as string[],
    client: c,
    step,
  };
}

describe('first sign-in of an owner: enrollment', () => {
  it('sets up the authenticator, returns 10 recovery codes once and rotates the session', async () => {
    const owner = await staffWithPassword(t, 'owner');
    const web = client(t);
    const first = await login(web, owner);
    expect(first.next).toBe('mfa_setup');
    const pendingCookie = web.cookie!;

    const setup = await web.post(SETUP);
    expect(setup.statusCode).toBe(200);
    const { secret, otpauthUri, issuer, accountName } = setup.json();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(issuer).toBe('IAS Florida');
    expect(accountName).toBe(owner.email);
    expect(otpauthUri).toMatch(/^otpauth:\/\/totp\/IAS%20Florida:/);
    expect(new URL(otpauthUri).searchParams.get('secret')).toBe(secret);

    // Stored encrypted, not active yet.
    let row = await staffRow(t, owner.id);
    expect(row.totpEnabled).toBe(false);
    expect(row.totpPendingSecretEnc).not.toContain(secret);
    expect(decrypt(t.config.APP_ENCRYPTION_KEY, row.totpPendingSecretEnc!)).toBe(secret);

    const wrong = await web.post(ENABLE, { code: codeForStep(secret, currentStep() - 5) });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.fields.code).toBeDefined();

    const step = currentStep();
    const res = await web.post(ENABLE, { code: codeForStep(secret, step) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.next).toBe('done');
    expect(body.who.mfa).toEqual({
      required: true,
      enabled: true,
      pending: false,
      recoveryCodesLeft: 10,
    });
    expect(body.recoveryCodes).toHaveLength(10);
    expect(new Set(body.recoveryCodes).size).toBe(10);
    for (const code of body.recoveryCodes) expect(code).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);

    // New session token; the password-only one is revoked.
    expect(web.cookie).toBeDefined();
    expect(web.cookie).not.toBe(pendingCookie);
    const old = await t.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      cookies: { ias_session: pendingCookie },
    });
    expect(old.statusCode).toBe(401);
    expect((await web.get('/api/v1/team/me')).statusCode).toBe(200);

    row = await staffRow(t, owner.id);
    expect(row).toMatchObject({
      totpEnabled: true,
      totpPendingSecretEnc: null,
      totpLastUsedStep: step,
    });
    expect(decrypt(t.config.APP_ENCRYPTION_KEY, row.totpSecretEnc!)).toBe(secret);
    expect(row.recoveryCodeHashes).toHaveLength(10);
    const stored = JSON.stringify(row);
    for (const code of body.recoveryCodes) {
      expect(stored).not.toContain(code);
      expect(stored).not.toContain(code.replace('-', ''));
    }
    const audits = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'auth.mfa_enabled'));
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits)).not.toContain(secret);
  });

  it('returns the rotated token in the body for native apps', async () => {
    const dispatcher = await staffWithPassword(t, 'dispatcher');
    const ios = client(t, { platform: 'ios' });
    const first = await login(ios, dispatcher);
    const pendingToken = first.token as string;
    const { secret } = (await ios.post(SETUP)).json();
    const res = await ios.post(ENABLE, { code: codeForStep(secret, currentStep()) });
    expect(res.statusCode).toBe(200);
    expect(res.json().token).toBeTruthy();
    expect(res.json().token).not.toBe(pendingToken);
    expect(res.cookies).toHaveLength(0);
    const [pending] = await t.db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, sha256Hex(pendingToken)));
    expect(pending!.revokedAt).not.toBeNull();
    const [full] = await t.db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, sha256Hex(ios.token!)));
    expect(full).toMatchObject({ mfaPending: false, platform: 'ios' });
    expect((full!.expiresAt.getTime() - Date.now()) / 86_400_000).toBeGreaterThan(29.9);
  });

  it('requires starting setup before enabling, and a session for every step', async () => {
    const owner = await staffWithPassword(t, 'owner');
    const web = client(t);
    await login(web, owner);
    expect((await web.post(ENABLE, { code: '123456' })).statusCode).toBe(409);
    const anon = client(t);
    expect((await anon.post(SETUP)).statusCode).toBe(401);
    expect((await anon.post(ENABLE, { code: '123456' })).statusCode).toBe(401);
    expect((await anon.post(VERIFY, { code: '123456' })).statusCode).toBe(401);
  });

  it('validates codes', async () => {
    const owner = await staffWithPassword(t, 'owner');
    const web = client(t);
    await login(web, owner);
    await web.post(SETUP);
    const res = await web.post(ENABLE, { code: '12ab56' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
  });

  it('refuses setup without the CSRF header on a cookie session', async () => {
    const owner = await staffWithPassword(t, 'owner');
    const web = client(t);
    await login(web, owner);
    const res = await t.app.inject({
      method: 'POST',
      url: SETUP,
      payload: {},
      cookies: { ias_session: web.cookie! },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('sign-in with two-step verification', () => {
  it('asks for the code, accepts it once and rotates the session', async () => {
    const owner = await staffWithPassword(t, 'owner');
    const { secret, step } = await enroll(owner);

    const web = client(t);
    const res = await login(web, owner);
    expect(res.next).toBe('mfa_verify');
    expect(res.who.mfa).toMatchObject({ enabled: true, pending: true });
    const pendingCookie = web.cookie!;
    expect((await web.get('/api/v1/team/staff')).json().error.code).toBe('mfa_required');
    // Already set up: can't be replaced from a password-only session.
    expect((await web.post(SETUP)).statusCode).toBe(409);

    // The code used during enrollment can't be replayed.
    const replay = await web.post(VERIFY, { code: codeForStep(secret, step) });
    expect(replay.statusCode).toBe(400);

    const next = codeForStep(secret, step + 1);
    const ok = await web.post(VERIFY, { code: `${next.slice(0, 3)} ${next.slice(3)}` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().next).toBe('done');
    expect(web.cookie).not.toBe(pendingCookie);
    expect((await web.get('/api/v1/team/staff')).statusCode).toBe(200);
    expect((await staffRow(t, owner.id)).totpLastUsedStep).toBe(step + 1);

    // Same code on another device: replay.
    const other = client(t);
    await login(other, owner);
    expect((await other.post(VERIFY, { code: next })).statusCode).toBe(400);
    // Older step: also refused.
    expect((await other.post(VERIFY, { code: codeForStep(secret, step) })).statusCode).toBe(400);

    const audit = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'auth.mfa_verified'));
    expect(audit[0]!.metadata).toMatchObject({ method: 'totp' });
  });

  it('accepts each recovery code exactly once', async () => {
    const dispatcher = await staffWithPassword(t, 'dispatcher');
    const { recoveryCodes } = await enroll(dispatcher);
    const web = client(t);
    await login(web, dispatcher);
    const res = await web.post(VERIFY, { recoveryCode: recoveryCodes[3]!.toUpperCase() });
    expect(res.statusCode).toBe(200);
    expect(res.json().who.mfa.recoveryCodesLeft).toBe(9);
    const audit = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'auth.mfa_verified'));
    expect(audit[0]!.metadata).toMatchObject({ method: 'recovery_code', recoveryCodesLeft: 9 });

    const again = client(t);
    await login(again, dispatcher);
    expect((await again.post(VERIFY, { recoveryCode: recoveryCodes[3] })).statusCode).toBe(400);
    expect((await again.post(VERIFY, { recoveryCode: 'abcde-fghjk' })).statusCode).toBe(400);
    expect((await again.post(VERIFY, { recoveryCode: recoveryCodes[4] })).statusCode).toBe(200);
  });

  it("does not accept another person's recovery code", async () => {
    const a = await staffWithPassword(t, 'dispatcher');
    const b = await staffWithPassword(t, 'dispatcher');
    const { recoveryCodes } = await enroll(a);
    await enroll(b);
    const web = client(t);
    await login(web, b);
    expect((await web.post(VERIFY, { recoveryCode: recoveryCodes[0] })).statusCode).toBe(400);
  });

  it('wants exactly one of code or recovery code', async () => {
    const owner = await staffWithPassword(t, 'owner');
    const { recoveryCodes, secret } = await enroll(owner);
    const web = client(t);
    await login(web, owner);
    const both = await web.post(VERIFY, {
      code: codeForStep(secret, currentStep()),
      recoveryCode: recoveryCodes[0],
    });
    expect(both.statusCode).toBe(400);
    expect((await web.post(VERIFY, {})).statusCode).toBe(400);
  });

  it('locks the account after 5 wrong codes and ends the half-signed-in session', async () => {
    const owner = await staffWithPassword(t, 'owner');
    const { secret } = await enroll(owner);
    const web = client(t);
    await login(web, owner);
    const step = currentStep();
    for (let i = 0; i < 4; i++) {
      const res = await web.post(VERIFY, { code: codeForStep(secret, step + 10 + i) });
      expect(res.statusCode).toBe(400);
    }
    const fifth = await web.post(VERIFY, { code: codeForStep(secret, step + 20) });
    expect(fifth.statusCode).toBe(429);
    expect((await web.get('/api/v1/auth/me')).statusCode).toBe(401);
    // Locked: even the right password is refused now.
    const again = await client(t).post(LOGIN, { email: owner.email, password: owner.password });
    expect(again.statusCode).toBe(429);
    const lockouts = await t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'auth.lockout'), eq(auditLog.entityId, owner.id)));
    expect(lockouts[0]!.metadata).toMatchObject({ stage: 'mfa' });
  });

  it('refuses verify on a fully signed-in session', async () => {
    const owner = await staffWithPassword(t, 'owner');
    const { client: web, secret } = await enroll(owner);
    const res = await web.post(VERIFY, { code: codeForStep(secret, currentStep() + 1) });
    expect(res.statusCode).toBe(409);
  });

  it('asks for setup again (and blocks verify) after the owner resets two-step verification', async () => {
    const dispatcher = await staffWithPassword(t, 'dispatcher');
    await enroll(dispatcher);
    await t.db
      .update(staffUsers)
      .set({ totpEnabled: false, totpSecretEnc: null, recoveryCodeHashes: null })
      .where(eq(staffUsers.id, dispatcher.id));
    const web = client(t);
    expect((await login(web, dispatcher)).next).toBe('mfa_setup');
    expect((await web.post(VERIFY, { code: '123456' })).statusCode).toBe(409);
  });
});

describe('technicians (two-step optional)', () => {
  it('can turn it on from a signed-in session with their password, and then need it to sign in', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const phone = client(t, { platform: 'android' });
    const laptop = client(t);
    expect((await login(phone, tech)).next).toBe('done');
    await login(laptop, tech);

    expect((await phone.post(SETUP)).statusCode).toBe(400); // password needed
    const wrong = await phone.post(SETUP, { password: 'not my password!!' });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.fields.password).toBeDefined();
    const setup = await phone.post(SETUP, { password: tech.password });
    expect(setup.statusCode).toBe(200);
    const { secret } = setup.json();
    const enabled = await phone.post(ENABLE, { code: codeForStep(secret, currentStep()) });
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json().who.mfa).toMatchObject({ required: false, enabled: true });
    // The other device is signed out; this one got a new token.
    expect((await laptop.get('/api/v1/auth/me')).statusCode).toBe(401);
    expect((await phone.get('/api/v1/team/me')).statusCode).toBe(200);

    const next = client(t);
    const res = await login(next, tech);
    expect(res.next).toBe('mfa_verify');
    expect((await next.get('/api/v1/team/me')).statusCode).toBe(401);
  });
});

describe('replacing the authenticator and recovery codes', () => {
  it('keeps the old authenticator until the new one is confirmed', async () => {
    const owner = await staffWithPassword(t, 'owner');
    const { client: web, secret: oldSecret, step } = await enroll(owner);
    const otherDevice = client(t);
    await login(otherDevice, owner);
    await otherDevice.post(VERIFY, { code: codeForStep(oldSecret, step + 1) });

    const setup = await web.post(SETUP, { password: owner.password });
    expect(setup.statusCode).toBe(200);
    const newSecret = setup.json().secret as string;
    expect(newSecret).not.toBe(oldSecret);
    let row = await staffRow(t, owner.id);
    expect(decrypt(t.config.APP_ENCRYPTION_KEY, row.totpSecretEnc!)).toBe(oldSecret);

    const res = await web.post(ENABLE, { code: codeForStep(newSecret, currentStep()) });
    expect(res.statusCode).toBe(200);
    row = await staffRow(t, owner.id);
    expect(decrypt(t.config.APP_ENCRYPTION_KEY, row.totpSecretEnc!)).toBe(newSecret);
    expect((await otherDevice.get('/api/v1/auth/me')).statusCode).toBe(401);
    expect((await web.get('/api/v1/auth/me')).statusCode).toBe(200);
  });

  it('regenerates recovery codes with a current code; the old ones stop working', async () => {
    const owner = await staffWithPassword(t, 'owner');
    const { client: web, secret, step, recoveryCodes } = await enroll(owner);
    expect((await web.post(RECOVERY, { code: codeForStep(secret, step) })).statusCode).toBe(400); // replay
    const res = await web.post(RECOVERY, { code: codeForStep(secret, step + 1) });
    expect(res.statusCode).toBe(200);
    const fresh = res.json().recoveryCodes as string[];
    expect(fresh).toHaveLength(10);
    expect(fresh).not.toContain(recoveryCodes[0]);

    const signIn = client(t);
    await login(signIn, owner);
    expect((await signIn.post(VERIFY, { recoveryCode: recoveryCodes[0] })).statusCode).toBe(400);
    expect((await signIn.post(VERIFY, { recoveryCode: fresh[0] })).statusCode).toBe(200);
  });

  it('does not allow regenerating recovery codes from a password-only session', async () => {
    const owner = await staffWithPassword(t, 'owner');
    const { secret } = await enroll(owner);
    const web = client(t);
    await login(web, owner);
    const res = await web.post(RECOVERY, { code: codeForStep(secret, currentStep() + 1) });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('mfa_required');
  });
});
