/**
 * DEMO_SIGN_IN_WITHOUT_CODE (the local demo): request-code and register hand the
 * code back so the client app signs customers in with the phone number alone.
 * Production refuses the setting.
 */
import type * as NotificationsServiceModule from '../notifications/service';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotifyInput } from '../notifications/service';
import { setupTestApp, testConfig, type TestContext } from '../../../test/helpers';
import { client } from './test-support';

vi.mock('../notifications/service', async (importOriginal) => ({
  ...(await importOriginal<typeof NotificationsServiceModule>()),
  notify: vi.fn(async (_db: unknown, _input: NotifyInput) => undefined),
}));

let t: TestContext;
beforeAll(async () => {
  process.env.AUTH_RESPONSE_FLOOR_MS = '0';
  t = await setupTestApp({ DEMO_SIGN_IN_WITHOUT_CODE: 'true' });
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

describe('DEMO_SIGN_IN_WITHOUT_CODE=true', () => {
  it('tells the customer app through the public business info that no code is sent', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/business-info' });
    expect(res.statusCode).toBe(200);
    expect(res.json().signInWithoutCode).toBe(true);
  });

  it('request-code answers with the code and it signs the customer in', async () => {
    const customer = await t.customer();
    await t.portalUser(customer.id, { phone: '+13055550199', status: 'active' });
    const c = client(t);
    const requested = await c.post('/api/v1/auth/portal/request-code', { phone: '+13055550199' });
    expect(requested.statusCode).toBe(202);
    const { demoCode } = requested.json() as { ok: true; demoCode?: string };
    expect(demoCode).toMatch(/^\d{6}$/);
    const verified = await c.post('/api/v1/auth/portal/verify-code', { phone: '+13055550199', code: demoCode });
    expect(verified.statusCode).toBe(200);
    expect(verified.json()).toMatchObject({ next: 'done', who: { kind: 'portal' } });
  });

  it('ignores the hourly cap per phone, so trying over and over keeps working', async () => {
    const customer = await t.customer();
    await t.portalUser(customer.id, { phone: '+13055550196', status: 'active' });
    const c = client(t);
    for (let i = 0; i < 7; i++) {
      const res = await c.post('/api/v1/auth/portal/request-code', { phone: '+13055550196' });
      expect(res.statusCode).toBe(202);
      expect((res.json() as { demoCode?: string }).demoCode).toMatch(/^\d{6}$/);
    }
  });

  it('says nothing for a phone without an account (same answer as always)', async () => {
    const res = await client(t).post('/api/v1/auth/portal/request-code', { phone: '+13055550198' });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ ok: true });
  });

  it('register answers with the code and the new customer lands on "awaiting approval"', async () => {
    const c = client(t);
    const registered = await c.post('/api/v1/auth/portal/register', {
      name: 'Demo Person',
      phone: '+13055550197',
      language: 'en',
      smsConsent: true,
    });
    expect(registered.statusCode).toBe(202);
    const { demoCode } = registered.json() as { ok: true; demoCode?: string };
    expect(demoCode).toMatch(/^\d{6}$/);
    const verified = await c.post('/api/v1/auth/portal/verify-code', { phone: '+13055550197', code: demoCode });
    expect(verified.statusCode).toBe(200);
    expect(verified.json().next).toBe('awaiting_approval');
  });

  it('is off by default and refused in production', () => {
    expect(testConfig().DEMO_SIGN_IN_WITHOUT_CODE).toBe(false);
    expect(() => testConfig({ NODE_ENV: 'production', DEMO_SIGN_IN_WITHOUT_CODE: 'true' })).toThrow(
      /DEMO_SIGN_IN_WITHOUT_CODE \(cannot be true in production/,
    );
  });
});
