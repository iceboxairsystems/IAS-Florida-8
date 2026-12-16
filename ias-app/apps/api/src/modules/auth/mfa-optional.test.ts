/**
 * MFA_ENFORCED=false (the local demo): owners and dispatchers sign in with the
 * password alone, two-step stays available, and whoever turned it on keeps verifying.
 */
import type * as NotificationsServiceModule from '../notifications/service';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotifyInput } from '../notifications/service';
import { setupTestApp, testConfig, type TestContext } from '../../../test/helpers';
import { client, staffWithPassword } from './test-support';

vi.mock('../notifications/service', async (importOriginal) => ({
  ...(await importOriginal<typeof NotificationsServiceModule>()),
  notify: vi.fn(async (_db: unknown, _input: NotifyInput) => undefined),
}));

let t: TestContext;
beforeAll(async () => {
  process.env.AUTH_RESPONSE_FLOOR_MS = '0';
  t = await setupTestApp({ MFA_ENFORCED: 'false' });
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

describe('MFA_ENFORCED=false', () => {
  it('lets an owner in with the password alone and reports two-step as optional', async () => {
    const owner = await staffWithPassword(t, 'owner');
    const c = client(t);
    const res = await c.post('/api/v1/auth/staff/login', { email: owner.email, password: owner.password });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ next: 'done', who: { role: 'owner', mfa: { required: false, enabled: false, pending: false } } });
    // The session is fully usable (no mfa_required on protected routes).
    const me = await c.get('/api/v1/team/me');
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ email: owner.email, mfaRequired: false });
  });

  it('still asks for the code when the person turned two-step on', async () => {
    const owner = await staffWithPassword(t, 'owner', { totpEnabled: true, totpSecretEnc: 'unused' });
    const c = client(t);
    const res = await c.post('/api/v1/auth/staff/login', { email: owner.email, password: owner.password });
    expect(res.statusCode).toBe(200);
    expect(res.json().next).toBe('mfa_verify');
    expect((await c.get('/api/v1/team/me')).statusCode).toBe(401);
  });

  it('is refused in production and defaults to enforced', () => {
    expect(testConfig().MFA_ENFORCED).toBe(true);
    expect(() => testConfig({ NODE_ENV: 'production', MFA_ENFORCED: 'false' })).toThrow(/MFA_ENFORCED \(cannot be false in production/);
  });
});
