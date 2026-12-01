/**
 * End-to-end with the real notifications outbox (no mocks): the messages the
 * auth flows queue are deliverable and carry what the person needs.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { notifications } from '../../db/schema';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { client, staffWithPassword, STRONG_PASSWORD } from './test-support';

let t: TestContext;
beforeAll(async () => {
  process.env.AUTH_RESPONSE_FLOOR_MS = '0';
  t = await setupTestApp();
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

const DELIVERABLE = ['queued', 'sending', 'sent'];

async function outboxFor(
  key: 'login_code' | 'staff_invite' | 'staff_password_reset' | 'registration_received',
  destination?: string,
) {
  const rows = await t.db
    .select()
    .from(notifications)
    .where(
      destination
        ? and(eq(notifications.key, key), eq(notifications.destination, destination))
        : eq(notifications.key, key),
    );
  return rows;
}

describe('auth messages through the real outbox', () => {
  it('texts a sign-in code that works', async () => {
    const customer = await t.customer();
    await t.portalUser(customer.id, { phone: '+13055550101', language: 'es' });
    const phone = client(t, { platform: 'ios' });
    expect(
      (await phone.post('/api/v1/auth/portal/request-code', { phone: '+13055550101' })).statusCode,
    ).toBe(202);
    const [sms] = await outboxFor('login_code', '+13055550101');
    expect(sms).toBeDefined();
    expect(sms!.channel).toBe('sms');
    expect(sms!.language).toBe('es');
    expect(DELIVERABLE).toContain(sms!.status);
    const code = /\b(\d{6})\b/.exec(sms!.body)?.[1];
    expect(code).toBeDefined();
    const res = await phone.post('/api/v1/auth/portal/verify-code', {
      phone: '+13055550101',
      code,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().next).toBe('done');
  });

  it('emails an invite whose link sets the password', async () => {
    const owner = await t.staff('owner');
    const res = await client(t).post(
      '/api/v1/team/staff',
      { name: 'Luis Ortega', email: 'luis@iasflorida.com', role: 'technician', language: 'es' },
      { authorization: `Bearer ${owner.token}` },
    );
    expect(res.statusCode).toBe(201);
    const [email] = await outboxFor('staff_invite', 'luis@iasflorida.com');
    expect(email).toBeDefined();
    expect(email!.channel).toBe('email');
    expect(DELIVERABLE).toContain(email!.status);
    const token = /#token=([A-Za-z0-9_-]{43})/.exec(email!.body)?.[1];
    expect(token).toBeDefined();
    expect(email!.body).toContain('Técnico');
    const accepted = await client(t).post('/api/v1/auth/staff/accept-invite', {
      token,
      password: STRONG_PASSWORD,
    });
    expect(accepted.statusCode).toBe(200);
  });

  it('emails a password reset link that works', async () => {
    const tech = await staffWithPassword(t, 'technician');
    await client(t).post('/api/v1/auth/staff/forgot-password', { email: tech.email });
    const [email] = await outboxFor('staff_password_reset', tech.email);
    expect(email).toBeDefined();
    expect(DELIVERABLE).toContain(email!.status);
    const token = /#token=([A-Za-z0-9_-]{43})/.exec(email!.body)?.[1];
    const reset = await client(t).post('/api/v1/auth/staff/reset-password', {
      token,
      password: 'sunrise over biscayne bay',
    });
    expect(reset.statusCode).toBe(200);
  });

  it('confirms a new registration once the phone is verified', async () => {
    const phone = client(t);
    await phone.post('/api/v1/auth/portal/register', {
      name: 'Carmen Díaz',
      phone: '+17865550142',
      language: 'es',
      smsConsent: true,
    });
    expect(await outboxFor('registration_received')).toHaveLength(0);
    const [sms] = await outboxFor('login_code', '+17865550142');
    const code = /\b(\d{6})\b/.exec(sms!.body)?.[1];
    expect(
      (await phone.post('/api/v1/auth/portal/verify-code', { phone: '+17865550142', code }))
        .statusCode,
    ).toBe(200);
    const confirmations = await outboxFor('registration_received');
    expect(confirmations.length).toBeGreaterThan(0);
    expect(confirmations.some((m) => m.body.includes('Carmen'))).toBe(true);
  });
});
