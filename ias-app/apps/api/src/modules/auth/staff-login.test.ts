import type * as NotificationsServiceModule from '../notifications/service';
import { and, eq } from 'drizzle-orm';
import { hash } from '@node-rs/argon2';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotifyInput } from '../notifications/service';
import { auditLog, sessions, staffUsers } from '../../db/schema';
import { sha256Hex } from '../../lib/crypto';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import {
  client,
  errorShape,
  nextIp,
  staffRow,
  staffWithPassword,
  STRONG_PASSWORD,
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
beforeEach(async () => {
  outbox.length = 0;
  await t.reset();
});
afterAll(async () => t.close());

const LOGIN = '/api/v1/auth/staff/login';

describe('POST /auth/staff/login', () => {
  it('signs a technician in on the web with an HttpOnly cookie and no token in the body', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const web = client(t);
    const res = await web.post(LOGIN, { email: tech.email.toUpperCase(), password: tech.password });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.token).toBeUndefined();
    expect(body.next).toBe('done');
    expect(body.who).toMatchObject({
      kind: 'staff',
      id: tech.id,
      role: 'technician',
      mfa: { required: false, enabled: false, pending: false },
    });
    expect(body.who.permissions).toContain('jobs.work');
    expect(JSON.stringify(body)).not.toContain('passwordHash');

    const cookie = res.cookies.find((c) => c.name === 'ias_session')!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe('Lax');
    expect(cookie.path).toBe('/api');
    expect(cookie.secure).toBeFalsy(); // COOKIE_SECURE is false outside production
    expect(cookie.value.length).toBeGreaterThanOrEqual(43);
    // Only the hash is stored.
    const [row] = await t.db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, sha256Hex(cookie.value)));
    expect(row).toMatchObject({
      subjectType: 'staff',
      subjectId: tech.id,
      mfaPending: false,
      platform: 'web',
      ip: web.ip,
    });
    const stored = await t.db.select().from(sessions);
    expect(JSON.stringify(stored)).not.toContain(cookie.value);
    // Web session: absolute 7 days.
    const days = (row!.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);

    const me = await web.get('/api/v1/auth/me');
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ who: { kind: 'staff', id: tech.id }, next: 'done' });
    expect((await staffRow(t, tech.id)).lastLoginAt).not.toBeNull();
  });

  it('gives native apps a bearer token in the body and no cookie (30-day session)', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const ios = client(t, { platform: 'ios' });
    const res = await ios.post(LOGIN, { email: tech.email, password: tech.password });
    expect(res.statusCode).toBe(200);
    expect(res.cookies.find((c) => c.name === 'ias_session')).toBeUndefined();
    const { token, expiresAt } = res.json();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const days = (new Date(expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    const me = await ios.get('/api/v1/team/me');
    expect(me.statusCode).toBe(200);
    expect(me.json().id).toBe(tech.id);
    const [row] = await t.db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, sha256Hex(token)));
    expect(row!.platform).toBe('ios');
  });

  it('never hands a token to a browser page that claims to be the native app', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const res = await client(t, { platform: 'android', origin: 'http://localhost:5174' }).post(
      LOGIN,
      {
        email: tech.email,
        password: tech.password,
      },
    );
    expect(res.statusCode).toBe(200);
    expect(res.json().token).toBeUndefined();
    expect(res.cookies.find((c) => c.name === 'ias_session')).toBeDefined();
  });

  it('starts owner and dispatcher sessions with two-step verification pending (15 minutes)', async () => {
    for (const role of ['owner', 'dispatcher'] as const) {
      const person = await staffWithPassword(t, role);
      const web = client(t);
      const res = await web.post(LOGIN, { email: person.email, password: person.password });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        next: 'mfa_setup',
        who: { mfa: { required: true, enabled: false, pending: true } },
      });
      const minutes = (new Date(res.json().expiresAt).getTime() - Date.now()) / 60_000;
      expect(minutes).toBeLessThanOrEqual(15);
      expect(minutes).toBeGreaterThan(14);
      // Nothing else works until two-step verification is done.
      const blocked = await web.get('/api/v1/team/me');
      expect(blocked.statusCode).toBe(401);
      expect(blocked.json().error.code).toBe('mfa_required');
      const me = await web.get('/api/v1/auth/me');
      expect(me.json().next).toBe('mfa_setup');
      expect((await staffRow(t, person.id)).lastLoginAt).toBeNull();
    }
  });

  it('answers the same for a wrong password, an unknown email, an unaccepted invite and a deactivated account', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const invited = await t.staff('technician'); // no password yet
    const inactive = await staffWithPassword(t, 'technician', { active: false });
    const responses = [
      await client(t).post(LOGIN, { email: tech.email, password: 'wrong password 123' }),
      await client(t).post(LOGIN, {
        email: 'nobody@iasflorida.com',
        password: 'wrong password 123',
      }),
      await client(t).post(LOGIN, { email: invited.email, password: 'wrong password 123' }),
      await client(t).post(LOGIN, { email: inactive.email, password: inactive.password }),
    ];
    const shapes = responses.map(errorShape);
    expect(shapes[0]).toEqual({
      status: 401,
      body: { error: { code: 'unauthorized', message: 'Email or password is incorrect' } },
    });
    for (const shape of shapes) expect(shape).toEqual(shapes[0]);
    for (const res of responses) expect(res.cookies).toHaveLength(0);
  });

  it('takes about as long for an unknown email as for a wrong password (dummy hash check)', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const time = async (email: string) => {
      const started = performance.now();
      await client(t).post(LOGIN, { email, password: 'wrong password 123' });
      return performance.now() - started;
    };
    await time('warmup@iasflorida.com');
    let known = 0;
    let unknown = 0;
    for (let i = 0; i < 3; i++) {
      known += await time(tech.email);
      unknown += await time(`ghost${i}@iasflorida.com`);
    }
    const ratio = unknown / known;
    expect(ratio).toBeGreaterThan(0.33);
    expect(ratio).toBeLessThan(3);
  });

  it('locks the account for 15 minutes after 5 failed attempts, even for the right password', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const attacker = client(t);
    for (let i = 0; i < 4; i++) {
      const res = await attacker.post(LOGIN, { email: tech.email, password: `guess number ${i}` });
      expect(res.statusCode).toBe(401);
    }
    // The attempt that locks the account already says so (no wasted right password afterwards).
    const fifth = await attacker.post(LOGIN, { email: tech.email, password: 'guess number 4' });
    expect(fifth.statusCode).toBe(429);
    expect(fifth.json().error.message).toMatch(/15 minutes/);
    const locked = await client(t).post(LOGIN, { email: tech.email, password: tech.password });
    expect(locked.statusCode).toBe(429);
    expect(locked.json().error.code).toBe('rate_limited');
    expect(locked.json().error.message).toMatch(/15 minutes/);
    const row = await staffRow(t, tech.id);
    expect(row.lockedUntil!.getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    const audits = await t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'auth.lockout'), eq(auditLog.entityId, tech.id)));
    expect(audits).toHaveLength(1);

    // When the lock expires the right password works and the counter starts over.
    await t.db
      .update(staffUsers)
      .set({ lockedUntil: new Date(Date.now() - 1000) })
      .where(eq(staffUsers.id, tech.id));
    const ok = await client(t).post(LOGIN, { email: tech.email, password: tech.password });
    expect(ok.statusCode).toBe(200);
    expect(await staffRow(t, tech.id)).toMatchObject({ failedLoginCount: 0, lockedUntil: null });
  });

  it('counts parallel guesses: no more than 5 are checked before the lock', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        client(t).post(LOGIN, { email: tech.email, password: `parallel guess ${i}` }),
      ),
    );
    const statuses = results.map((r) => r.statusCode).sort();
    // Five are checked; the fifth is the one that locks and answers 429 like the three that never ran.
    expect(statuses.filter((s) => s === 401)).toHaveLength(4);
    expect(statuses.filter((s) => s === 429)).toHaveLength(4);
  });

  it('also "locks" unknown emails, so a lock does not reveal that an account exists', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const real: unknown[] = [];
    const fake: unknown[] = [];
    for (let i = 0; i < 6; i++) {
      real.push(
        errorShape(await client(t).post(LOGIN, { email: tech.email, password: `nope nope ${i}` })),
      );
      fake.push(
        errorShape(
          await client(t).post(LOGIN, {
            email: 'ghost@iasflorida.com',
            password: `nope nope ${i}`,
          }),
        ),
      );
    }
    expect(fake).toEqual(real);
    expect((real[5] as { status: number }).status).toBe(429);
  });

  it('upgrades weak password hashes on sign-in', async () => {
    const weak = await hash(STRONG_PASSWORD, { memoryCost: 4096, timeCost: 1, parallelism: 1 });
    const tech = await t.staff('technician', { passwordHash: weak });
    const res = await client(t).post(LOGIN, { email: tech.email, password: STRONG_PASSWORD });
    expect(res.statusCode).toBe(200);
    const row = await staffRow(t, tech.id);
    expect(row.passwordHash).not.toBe(weak);
    expect(row.passwordHash).toContain('m=19456,t=2,p=1');
  });

  it('rejects invalid input with field errors', async () => {
    const res = await client(t).post(LOGIN, { email: 'not-an-email', password: '' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
    expect(Object.keys(res.json().error.fields)).toEqual(
      expect.arrayContaining(['email', 'password']),
    );
  });

  it('refuses requests without the app header or from another site (login CSRF)', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const noHeader = await t.app.inject({
      method: 'POST',
      url: LOGIN,
      payload: { email: tech.email, password: tech.password },
      remoteAddress: nextIp(),
    });
    expect(noHeader.statusCode).toBe(403);
    const evil = await client(t, { origin: 'https://evil.example' }).post(LOGIN, {
      email: tech.email,
      password: tech.password,
    });
    expect(evil.statusCode).toBe(403);
    expect(evil.cookies).toHaveLength(0);
  });

  it('ends the session the browser had before signing in (session fixation)', async () => {
    const a = await staffWithPassword(t, 'technician');
    const b = await staffWithPassword(t, 'technician');
    const web = client(t);
    await web.post(LOGIN, { email: a.email, password: a.password });
    const first = web.cookie!;
    await web.post(LOGIN, { email: b.email, password: b.password });
    expect(web.cookie).not.toBe(first);
    const [old] = await t.db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, sha256Hex(first)));
    expect(old!.revokedAt).not.toBeNull();
  });

  it('audits sign-ins without secrets', async () => {
    const tech = await staffWithPassword(t, 'technician');
    await client(t).post(LOGIN, { email: tech.email, password: 'wrong password 123' });
    const res = await client(t).post(LOGIN, { email: tech.email, password: tech.password });
    const cookie = res.cookies[0]!.value;
    const rows = await t.db.select().from(auditLog);
    const actions = rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['auth.login_failed', 'auth.login_succeeded']));
    const ok = rows.find((r) => r.action === 'auth.login_succeeded')!;
    expect(ok).toMatchObject({ actorType: 'staff', actorId: tech.id, entityId: tech.id });
    expect(ok.ip).toBeTruthy();
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain(tech.password);
    expect(dump).not.toContain('wrong password 123');
    expect(dump).not.toContain(cookie);
  });
});

describe('sessions', () => {
  it('blocks cookie requests that change data without the CSRF header or from a foreign origin', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const web = client(t);
    await web.post(LOGIN, { email: tech.email, password: tech.password });
    const cookie = web.cookie!;

    const noHeader = await t.app.inject({
      method: 'PATCH',
      url: '/api/v1/team/me',
      payload: { name: 'Hacked Name' },
      cookies: { ias_session: cookie },
    });
    expect(noHeader.statusCode).toBe(403);
    expect(noHeader.json().error.message).toMatch(/CSRF/);

    const badOrigin = await t.app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { 'x-requested-with': 'ias-app', origin: 'https://evil.example' },
      cookies: { ias_session: cookie },
    });
    expect(badOrigin.statusCode).toBe(403);
    expect((await staffRow(t, tech.id)).name).not.toBe('Hacked Name');

    // Reads are fine, and so are writes with the header from an allowed origin.
    const read = await t.app.inject({
      method: 'GET',
      url: '/api/v1/team/me',
      cookies: { ias_session: cookie },
    });
    expect(read.statusCode).toBe(200);
    const write = await t.app.inject({
      method: 'PATCH',
      url: '/api/v1/team/me',
      payload: { name: 'New Name' },
      headers: { 'x-requested-with': 'ias-app', origin: 'http://localhost:5174' },
      cookies: { ias_session: cookie },
    });
    expect(write.statusCode).toBe(200);
  });

  it('does not apply the cookie CSRF rule to bearer tokens (native apps)', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const ios = client(t, { platform: 'ios' });
    await ios.post(LOGIN, { email: tech.email, password: tech.password });
    const res = await t.app.inject({
      method: 'PATCH',
      url: '/api/v1/team/me',
      payload: { name: 'From Phone' },
      headers: { authorization: `Bearer ${ios.token}` },
    });
    expect(res.statusCode).toBe(200);
  });

  it('logs out: the session stops working and the cookie is cleared', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const web = client(t);
    await web.post(LOGIN, { email: tech.email, password: tech.password });
    const cookie = web.cookie!;
    const out = await web.post('/api/v1/auth/logout');
    expect(out.statusCode).toBe(204);
    expect(web.cookie).toBeUndefined();
    const after = await t.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      cookies: { ias_session: cookie },
    });
    expect(after.statusCode).toBe(401);
    // Logging out without a session is harmless.
    expect((await client(t).post('/api/v1/auth/logout')).statusCode).toBe(204);
  });

  it('logs out everywhere', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const phone = client(t, { platform: 'ios' });
    const laptop = client(t);
    await phone.post(LOGIN, { email: tech.email, password: tech.password });
    await laptop.post(LOGIN, { email: tech.email, password: tech.password });
    const res = await laptop.post('/api/v1/auth/logout-all');
    expect(res.statusCode).toBe(204);
    expect((await phone.get('/api/v1/auth/me')).statusCode).toBe(401);
    expect((await laptop.get('/api/v1/auth/me')).statusCode).toBe(401);
    expect((await client(t).post('/api/v1/auth/logout-all')).statusCode).toBe(401);
  });

  it('does not let a password-only (two-step pending) session sign everyone out', async () => {
    const owner = await staffWithPassword(t, 'owner');
    const attacker = client(t);
    await attacker.post(LOGIN, { email: owner.email, password: owner.password });
    const res = await attacker.post('/api/v1/auth/logout-all');
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('mfa_required');
  });

  it('requires a session for /auth/me', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/auth/me' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('unauthorized');
    const garbage = await t.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${'x'.repeat(43)}` },
    });
    expect(garbage.statusCode).toBe(401);
  });

  it('applies idle timeouts per platform', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const web = client(t);
    const ios = client(t, { platform: 'ios' });
    await web.post(LOGIN, { email: tech.email, password: tech.password });
    await ios.post(LOGIN, { email: tech.email, password: tech.password });
    // Last used 2 days ago: past the 12 h web limit, within the 7-day native limit.
    await t.db.update(sessions).set({ lastSeenAt: new Date(Date.now() - 2 * 86_400_000) });
    expect((await web.get('/api/v1/auth/me')).statusCode).toBe(401);
    expect((await ios.get('/api/v1/auth/me')).statusCode).toBe(200);
  });

  it('ends a two-step-pending session after 15 idle minutes', async () => {
    const owner = await staffWithPassword(t, 'owner');
    const ios = client(t, { platform: 'ios' });
    await ios.post(LOGIN, { email: owner.email, password: owner.password });
    await t.db.update(sessions).set({ lastSeenAt: new Date(Date.now() - 16 * 60_000) });
    expect((await ios.get('/api/v1/auth/me')).statusCode).toBe(401);
  });

  it('ignores sessions of deactivated staff', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const ios = client(t, { platform: 'ios' });
    await ios.post(LOGIN, { email: tech.email, password: tech.password });
    await t.db.update(staffUsers).set({ active: false }).where(eq(staffUsers.id, tech.id));
    expect((await ios.get('/api/v1/auth/me')).statusCode).toBe(401);
  });
});

describe('production-like config', () => {
  let prod: TestContext;
  beforeAll(async () => {
    prod = await setupTestApp({
      COOKIE_SECURE: 'true',
      CORS_ORIGINS:
        'https://team.iasflorida.com,https://app.iasflorida.com,capacitor://localhost,https://localhost',
    });
  });
  afterAll(async () => prod.close());

  it('sets the Secure flag when COOKIE_SECURE is on', async () => {
    const tech = await staffWithPassword(prod, 'technician', {
      email: 'secure-tech@test.iasflorida.com',
    });
    const res = await client(prod, { origin: 'https://team.iasflorida.com' }).post(LOGIN, {
      email: tech.email,
      password: tech.password,
    });
    expect(res.statusCode).toBe(200);
    expect(res.cookies.find((c) => c.name === 'ias_session')!.secure).toBe(true);
  });

  it('gives a token to the Capacitor apps (iOS and Android origins) but not to the web app origin', async () => {
    const tech = await staffWithPassword(prod, 'technician', {
      email: 'native-tech@test.iasflorida.com',
    });
    const ios = await client(prod, { platform: 'ios', origin: 'capacitor://localhost' }).post(
      LOGIN,
      { email: tech.email, password: tech.password },
    );
    expect(ios.statusCode).toBe(200);
    expect(ios.json().token).toBeTruthy();
    expect(ios.cookies).toHaveLength(0);
    const android = await client(prod, { platform: 'android', origin: 'https://localhost' }).post(
      LOGIN,
      { email: tech.email, password: tech.password },
    );
    expect(android.json().token).toBeTruthy();
    const web = await client(prod, { platform: 'ios', origin: 'https://team.iasflorida.com' }).post(
      LOGIN,
      { email: tech.email, password: tech.password },
    );
    expect(web.statusCode).toBe(200);
    expect(web.json().token).toBeUndefined();
  });
});

describe('response headers', () => {
  it('marks auth responses as not cacheable', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const res = await client(t, { platform: 'ios' }).post(LOGIN, {
      email: tech.email,
      password: tech.password,
    });
    expect(res.headers['cache-control']).toBe('no-store');
    const err = await client(t).post(LOGIN, { email: 'x@y.com', password: 'nope nope nope' });
    expect(err.headers['cache-control']).toBe('no-store');
  });
});
