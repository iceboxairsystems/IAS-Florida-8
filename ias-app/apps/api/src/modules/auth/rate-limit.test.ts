import type * as NotificationsServiceModule from '../notifications/service';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotifyInput } from '../notifications/service';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import {
  DEFAULT_AUTH_RATE_LIMITS,
  loadAuthLimits,
  UnknownAccountThrottle,
  LOCKOUT_MS,
} from './limits';
import { client, nextIp, staffWithPassword } from './test-support';

vi.mock('../notifications/service', async (importOriginal) => ({
  ...(await importOriginal<typeof NotificationsServiceModule>()),
  notify: vi.fn(async (_db: unknown, _input: NotifyInput) => undefined),
}));

let t: TestContext;
beforeAll(async () => {
  process.env.AUTH_RESPONSE_FLOOR_MS = '0';
  process.env.AUTH_RATE_LIMITS =
    'staffLogin=3/60,staffMfa=2/60,staffForgotPassword=2/60,staffActionToken=2/60,portalRequestCode=2/60,portalRegister=1/60,portalVerifyCode=2/60,accountActions=2/60';
  t = await setupTestApp();
  delete process.env.AUTH_RATE_LIMITS;
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

describe('per-IP rate limits on sign-in endpoints', () => {
  it('limits staff sign-in attempts per IP across different accounts', async () => {
    const a = await staffWithPassword(t, 'technician');
    const ip = nextIp();
    const c = client(t, { ip });
    const statuses = [];
    for (let i = 0; i < 3; i++)
      statuses.push(
        (
          await c.post('/api/v1/auth/staff/login', {
            email: `x${i}@test.com`,
            password: 'nope nope nope',
          })
        ).statusCode,
      );
    expect(statuses).toEqual([401, 401, 401]);
    const blocked = await c.post('/api/v1/auth/staff/login', {
      email: a.email,
      password: a.password,
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error).toMatchObject({ code: 'rate_limited' });
    expect(blocked.headers['retry-after']).toBeDefined();
    // Another IP is not affected.
    expect(
      (await client(t).post('/api/v1/auth/staff/login', { email: a.email, password: a.password }))
        .statusCode,
    ).toBe(200);
  });

  it.each([
    ['/api/v1/auth/portal/request-code', { phone: '+13055550101' }, 2],
    ['/api/v1/auth/portal/verify-code', { phone: '+13055550101', code: '123456' }, 2],
    [
      '/api/v1/auth/portal/register',
      { name: 'Rate Test', email: 'rate@example.com', language: 'en' },
      1,
    ],
    ['/api/v1/auth/staff/forgot-password', { email: 'someone@example.com' }, 2],
    [
      '/api/v1/auth/staff/reset-password',
      { token: 'A'.repeat(43), password: 'long enough password' },
      2,
    ],
    [
      '/api/v1/auth/staff/accept-invite',
      { token: 'A'.repeat(43), password: 'long enough password' },
      2,
    ],
    ['/api/v1/auth/staff/mfa/verify', { code: '123456' }, 2],
  ])('limits %s', async (url, body, allowed) => {
    const c = client(t);
    for (let i = 0; i < allowed; i++) expect((await c.post(url, body)).statusCode).not.toBe(429);
    const res = await c.post(url, body);
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('rate_limited');
  });

  it('keeps a separate counter per route', async () => {
    const ip = nextIp();
    const c = client(t, { ip });
    for (let i = 0; i < 3; i++)
      await c.post('/api/v1/auth/portal/request-code', { phone: '+13055550101' });
    expect(
      (await c.post('/api/v1/auth/portal/request-code', { phone: '+13055550101' })).statusCode,
    ).toBe(429);
    expect(
      (await c.post('/api/v1/auth/portal/verify-code', { phone: '+13055550101', code: '123456' }))
        .statusCode,
    ).toBe(400);
  });

  it('does not let a client dodge the limit with a forged X-Forwarded-For (no trusted proxy configured)', async () => {
    const ip = nextIp();
    const c = client(t, { ip });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      statuses.push(
        (
          await c.post(
            '/api/v1/auth/portal/request-code',
            { phone: '+13055550101' },
            { 'x-forwarded-for': `203.0.113.${i}` },
          )
        ).statusCode,
      );
    }
    expect(statuses).toEqual([202, 202, 429, 429]);
  });
});

describe('loadAuthLimits', () => {
  it('uses the defaults when nothing is set', () => {
    expect(loadAuthLimits({})).toEqual({ rate: DEFAULT_AUTH_RATE_LIMITS, responseFloorMs: 300 });
  });

  it('parses overrides', () => {
    const limits = loadAuthLimits({
      AUTH_RATE_LIMITS: ' staffLogin=20/600 , portalVerifyCode=4/120',
      AUTH_RESPONSE_FLOOR_MS: '0',
    });
    expect(limits.rate.staffLogin).toEqual({ max: 20, windowMs: 600_000 });
    expect(limits.rate.portalVerifyCode).toEqual({ max: 4, windowMs: 120_000 });
    expect(limits.rate.portalRegister).toEqual(DEFAULT_AUTH_RATE_LIMITS.portalRegister);
    expect(limits.responseFloorMs).toBe(0);
  });

  it.each(['staffLogin=10', 'nope=1/60', 'staffLogin=0/60', 'staffLogin=abc/60', 'toString=1/60'])(
    'rejects %s',
    (value) => {
      expect(() => loadAuthLimits({ AUTH_RATE_LIMITS: value })).toThrow(/AUTH_RATE_LIMITS/);
    },
  );

  it('rejects a bad response floor', () => {
    expect(() => loadAuthLimits({ AUTH_RESPONSE_FLOOR_MS: '-1' })).toThrow();
    expect(() => loadAuthLimits({ AUTH_RESPONSE_FLOOR_MS: '1.5' })).toThrow();
  });
});

describe('UnknownAccountThrottle', () => {
  it('mirrors the account lockout: 5 attempts, then 15 minutes', () => {
    const throttle = new UnknownAccountThrottle();
    const now = 1_000_000;
    for (let i = 0; i < 4; i++) expect(throttle.reserve('k', now)).toMatchObject({ allowed: true, locksOnFailure: false });
    // The fifth attempt is the one that "locks": it already answers with the lock end.
    expect(throttle.reserve('k', now)).toMatchObject({ allowed: true, locksOnFailure: true, lockedUntil: new Date(now + LOCKOUT_MS) });
    expect(throttle.reserve('k', now + 1000)).toMatchObject({ allowed: false, lockedUntil: new Date(now + LOCKOUT_MS) });
    expect(throttle.reserve('other', now).allowed).toBe(true);
    expect(throttle.reserve('k', now + LOCKOUT_MS + 1)).toMatchObject({ allowed: true, locksOnFailure: false });
  });

  it('stays bounded in memory', () => {
    const throttle = new UnknownAccountThrottle(3);
    for (let i = 0; i < 10; i++) throttle.reserve(`k${i}`);
    expect((throttle as unknown as { entries: Map<string, unknown> }).entries.size).toBe(3);
  });
});
