import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { DEFAULT_SETTINGS, businessSettingsSchema, type BusinessSettings } from '@ias/shared';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { auditLog } from '../../db/schema';
import { getSettings } from '../../lib/settings';

let t: TestContext;
beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

const url = '/api/v1/team/settings';
const clone = (): BusinessSettings => structuredClone(DEFAULT_SETTINGS);

describe('GET /team/settings', () => {
  it('returns the defaults to the office; technicians only get the field subset', async () => {
    const dispatcher = await t.staff('dispatcher');
    const res = await t.app.inject({ method: 'GET', url, headers: dispatcher.headers });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ settings: DEFAULT_SETTINGS, updatedAt: null, updatedBy: null });
    const tech = await t.staff('technician');
    expect((await t.app.inject({ method: 'GET', url, headers: tech.headers })).statusCode).toBe(403);
    const field = await t.app.inject({ method: 'GET', url: `${url}/field`, headers: tech.headers });
    expect(field.statusCode).toBe(200);
    expect(field.json()).toMatchObject({ timezone: DEFAULT_SETTINGS.timezone, regularHours: DEFAULT_SETTINGS.regularHours });
    expect(field.json()).not.toHaveProperty('deepFreezeMonthlyCents');
  });

  it('requires a session', async () => {
    expect((await t.app.inject({ method: 'GET', url })).statusCode).toBe(401);
    const c = await t.customer();
    const pu = await t.portalUser(c.id);
    expect((await t.app.inject({ method: 'GET', url, headers: pu.headers })).statusCode).toBe(401);
  });
});

describe('PUT /team/settings', () => {
  it('lets the owner save every setting and audits what changed', async () => {
    const owner = await t.staff('owner');
    const next = clone();
    next.diagnosticFeeCents = 12_900;
    next.holidays = ['2026-12-25', '2026-11-26'];
    next.officeHours[6] = { open: '09:00', close: '13:00' };
    const res = await t.app.inject({ method: 'PUT', url, headers: owner.headers, payload: next });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.settings).toMatchObject({ diagnosticFeeCents: 12_900, holidays: ['2026-11-26', '2026-12-25'] });
    expect(body.updatedBy).toMatchObject({ id: owner.id });
    expect(body.updatedAt).toBeTruthy();
    expect((await getSettings(t.db)).diagnosticFeeCents).toBe(12_900);

    const [entry] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'settings.updated'));
    expect(entry!.actorId).toBe(owner.id);
    expect(entry!.metadata).toMatchObject({
      changed: ['diagnosticFeeCents', 'officeHours', 'holidays'],
      changes: { diagnosticFeeCents: { from: 9900, to: 12_900 } },
    });

    // Saving the same values again writes no audit entry.
    await t.app.inject({ method: 'PUT', url, headers: owner.headers, payload: body.settings });
    expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'settings.updated'))).toHaveLength(1);
  });

  it('is owner-only', async () => {
    const dispatcher = await t.staff('dispatcher');
    expect((await t.app.inject({ method: 'PUT', url, headers: dispatcher.headers, payload: clone() })).statusCode).toBe(403);
    const tech = await t.staff('technician');
    expect((await t.app.inject({ method: 'PUT', url, headers: tech.headers, payload: clone() })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'PUT', url, payload: clone() })).statusCode).toBe(401);
  });

  it('rejects invalid settings with field errors', async () => {
    const owner = await t.staff('owner');
    const cases: [string, (s: Record<string, unknown>) => void][] = [
      ['timezone', (s) => (s.timezone = 'Mars/Olympus')],
      ['salesTaxRateBps', (s) => (s.salesTaxRateBps = 2500)],
      ['diagnosticFeeCents', (s) => (s.diagnosticFeeCents = -1)],
      ['afterHoursFeeCents', (s) => (s.afterHoursFeeCents = 99.5)],
      ['regularHours.1.close', (s) => ((s.regularHours as unknown[])[1] = { open: '17:00', close: '08:00' })],
      ['officeHours.2.open', (s) => ((s.officeHours as unknown[])[2] = { open: '8am', close: '17:00' })],
      ['regularHours', (s) => (s.regularHours = [null, null])],
      ['emergencyDispatchUntil', (s) => (s.emergencyDispatchUntil = '06:00')],
      ['holidays.0', (s) => (s.holidays = ['2026-02-30'])],
      ['holidays', (s) => (s.holidays = ['2026-12-25', '2026-12-25'])],
      ['defaultArrivalWindowMinutes', (s) => (s.defaultArrivalWindowMinutes = 100)],
      ['_', (s) => (s.unknownSetting = true)],
      ['deepFreezeMonthlyCents', (s) => delete s.deepFreezeMonthlyCents],
    ];
    for (const [field, mutate] of cases) {
      const payload = clone() as unknown as Record<string, unknown>;
      mutate(payload);
      const res = await t.app.inject({ method: 'PUT', url, headers: owner.headers, payload });
      expect(res.statusCode, field).toBe(400);
      expect(Object.keys(res.json().error.fields), field).toContain(field);
    }
    expect((await getSettings(t.db))).toEqual(DEFAULT_SETTINGS);
  });

  it('accepts the shipped defaults', () => {
    expect(businessSettingsSchema.safeParse(DEFAULT_SETTINGS).success).toBe(true);
  });
});

describe('GET /business-info (public)', () => {
  it('returns customer-facing prices and hours without signing in', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/business-info' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.deepFreezeMonthlyCents).toBe(DEFAULT_SETTINGS.deepFreezeMonthlyCents);
    expect(body.diagnosticFeeCents).toBe(DEFAULT_SETTINGS.diagnosticFeeCents);
    expect(body.emergencyDispatchUntil).toBe('22:00');
    // Real sign-in: the app keeps promising (and sending) a code.
    expect(body.signInWithoutCode).toBe(false);
    expect(res.headers['cache-control']).toContain('public');
  });

  it('follows the owner’s changes and exposes nothing else', async () => {
    const owner = await t.staff('owner');
    await t.app.inject({
      method: 'PUT',
      url: '/api/v1/team/settings',
      headers: owner.headers,
      payload: { ...DEFAULT_SETTINGS, deepFreezeMonthlyCents: 5900, holidays: ['2026-12-25'] },
    });
    const body = (await t.app.inject({ method: 'GET', url: '/api/v1/business-info' })).json();
    expect(body.deepFreezeMonthlyCents).toBe(5900);
    expect(body.holidays).toEqual(['2026-12-25']);
    expect(body).not.toHaveProperty('membershipGraceDays');
    expect(body).not.toHaveProperty('commercialDiagnosticFeeCents');
  });
});
