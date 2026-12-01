import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { toLocal } from '@ias/shared';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { customerContacts, notifications, notificationTemplates, pushDevices } from '../../db/schema';
import { notify, queueNotification, REDACTED_BODY } from './service';
import { smsSendTime } from './policy';

let t: TestContext;
beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

const rowsFor = (customerId: string) => t.db.select().from(notifications).where(eq(notifications.customerId, customerId));
const byChannel = <T extends { channel: string }>(rows: T[], channel: string) => rows.filter((r) => r.channel === channel);
const vars = {
  customerName: 'Maria',
  jobNumber: 'J-1001',
  summary: 'No cooling',
  date: 'Tuesday, December 1',
  time: '8:00\u202fAM',
  window: '8:00\u202fAM – 10:00\u202fAM',
  address: '1 Ocean Dr, Miami',
};

describe('notify', () => {
  it('queues a text and an email in the customer language when they consented', async () => {
    const c = await t.customer({ language: 'es', smsConsent: true, phone: '+13055550101', email: 'Maria@Example.com' });
    const at = new Date('2026-12-01T15:00:00Z'); // 10 AM in Miami
    await notify(t.db, { key: 'job_scheduled', customerId: c.id, vars, sendAfter: at, related: { type: 'job', id: c.propertyId } });
    const rows = await rowsFor(c.id);
    expect(rows).toHaveLength(2);
    const sms = byChannel(rows, 'sms')[0]!;
    expect(sms).toMatchObject({ status: 'queued', language: 'es', destination: '+13055550101', relatedEntityType: 'job' });
    expect(sms.body).toContain('Hola Maria, tu visita J-1001 quedo agendada para el Tuesday, December 1, 8:00 AM - 10:00 AM, en 1 Ocean Dr');
    expect(sms.body).toContain('Responde STOP para no recibir mensajes.');
    expect(sms.sendAfter.toISOString()).toBe(at.toISOString());
    const email = byChannel(rows, 'email')[0]!;
    expect(email).toMatchObject({ status: 'queued', destination: 'maria@example.com' });
    expect(email.subject).toBe('Tu visita está agendada para el Tuesday, December 1');
    expect(email.body).toContain('Horario de llegada: 8:00\u202fAM – 10:00\u202fAM\nDónde: 1 Ocean Dr, Miami\nServicio: No cooling');
    expect(email.htmlBody).toContain('<html lang="es"');
    expect(email.body).toContain('Hola Maria:');
  });

  it('records the text as skipped without consent and still emails', async () => {
    const c = await t.customer({ smsConsent: false });
    const result = await queueNotification(t.db, { key: 'invoice_sent', customerId: c.id, vars: { amount: '$10.00' } });
    expect(result).toMatchObject({ queued: 1, skipped: 1, duplicates: 0 });
    const rows = await rowsFor(c.id);
    expect(byChannel(rows, 'sms')[0]).toMatchObject({ status: 'skipped', skipReason: 'no_sms_consent' });
    expect(byChannel(rows, 'email')[0]).toMatchObject({ status: 'queued' });
  });

  it('skips a message the owner turned off', async () => {
    const c = await t.customer({ smsConsent: true });
    await t.db.insert(notificationTemplates).values({ key: 'job_completed', channel: 'sms', language: 'en', body: 'IAS Florida: done. Reply STOP to opt out.', enabled: false });
    await notify(t.db, { key: 'job_completed', customerId: c.id, vars: {} });
    const rows = await rowsFor(c.id);
    expect(byChannel(rows, 'sms')[0]).toMatchObject({ status: 'skipped', skipReason: 'template_disabled' });
    expect(byChannel(rows, 'email')[0]).toMatchObject({ status: 'queued' });
  });

  it('uses the owner edited text', async () => {
    const c = await t.customer({ smsConsent: true });
    await t.db
      .insert(notificationTemplates)
      .values({ key: 'job_completed', channel: 'sms', language: 'en', body: '{{companyName}}: all done, {{customerName}}! Reply STOP to opt out.' });
    await notify(t.db, { key: 'job_completed', customerId: c.id, vars: { customerName: 'Ana' } });
    expect(byChannel(await rowsFor(c.id), 'sms')[0]!.body).toBe('IAS Florida: all done, Ana! Reply STOP to opt out.');
  });

  it('respects email opt-out and missing destinations', async () => {
    const c = await t.customer({ emailOptOut: true, smsConsent: true, phone: null });
    await notify(t.db, { key: 'estimate_sent', customerId: c.id, vars: {} });
    const rows = await rowsFor(c.id);
    expect(byChannel(rows, 'email')[0]).toMatchObject({ status: 'skipped', skipReason: 'email_opt_out' });
    expect(byChannel(rows, 'sms')[0]).toMatchObject({ status: 'skipped', skipReason: 'no_phone', destination: '' });
  });

  it('falls back to the primary contact of a business without its own phone and email', async () => {
    const c = await t.customer({ type: 'commercial', phone: null, email: null, smsConsent: false });
    await t.db.insert(customerContacts).values([
      { customerId: c.id, name: 'Assistant', phone: '+13055550188', email: 'assistant@example.com', smsConsent: false },
      { customerId: c.id, name: 'Manager', phone: '+13055550199', email: 'pm@example.com', smsConsent: true, isPrimary: true, language: 'es' },
    ]);
    await notify(t.db, { key: 'visit_reminder', customerId: c.id, vars });
    const rows = await rowsFor(c.id);
    expect(byChannel(rows, 'sms')[0]).toMatchObject({ status: 'queued', destination: '+13055550199' });
    expect(byChannel(rows, 'email')[0]).toMatchObject({ status: 'queued', destination: 'pm@example.com' });
  });

  it('ignores a duplicate with the same dedupe key', async () => {
    const c = await t.customer({ smsConsent: true });
    const first = await queueNotification(t.db, { key: 'visit_reminder', customerId: c.id, vars, dedupeKey: 'visit_reminder:x:2026-12-01' });
    const second = await queueNotification(t.db, { key: 'visit_reminder', customerId: c.id, vars, dedupeKey: 'visit_reminder:x:2026-12-01' });
    expect(first.queued).toBe(2);
    expect(second).toMatchObject({ queued: 0, skipped: 0, duplicates: 2 });
    expect(await rowsFor(c.id)).toHaveLength(2);
  });

  it('writes inside the caller transaction (rolled back with it)', async () => {
    const c = await t.customer({ smsConsent: true });
    await expect(
      t.db.transaction(async (tx) => {
        await notify(tx, { key: 'job_canceled', customerId: c.id, vars });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await rowsFor(c.id)).toHaveLength(0);
  });

  it('sends login codes only where asked, without consent, and hides them in skipped rows', async () => {
    const result = await queueNotification(t.db, {
      key: 'login_code',
      to: { phone: '(786) 555-0142', language: 'es' },
      vars: { code: '482913', minutes: 10 },
    });
    expect(result.queued).toBe(1);
    const [row] = await t.db.select().from(notifications);
    expect(row).toMatchObject({ channel: 'sms', destination: '+17865550142', status: 'queued', language: 'es' });
    expect(row!.body).toBe('482913 es tu codigo para entrar a IAS Florida. Vence en 10 minutos. No lo compartas con nadie.');

    await t.db.insert(notificationTemplates).values({ key: 'login_code', channel: 'email', language: 'en', subject: '{{code}}', body: '{{code}}', enabled: false });
    await notify(t.db, { key: 'login_code', to: { email: 'x@example.com' }, vars: { code: '111111' } });
    const [skipped] = await t.db.select().from(notifications).where(eq(notifications.channel, 'email'));
    expect(skipped).toMatchObject({ status: 'skipped', skipReason: 'template_disabled', body: REDACTED_BODY });
  });

  it('checks consent by phone for an explicit number on customer messages', async () => {
    await t.customer({ phone: '+13055550111', smsConsent: false });
    await notify(t.db, { key: 'registration_received', to: { phone: '+13055550111' }, vars: {}, channels: ['sms'] });
    await t.customer({ phone: '+13055550112', smsConsent: true });
    await notify(t.db, { key: 'registration_received', to: { phone: '+13055550112' }, vars: {}, channels: ['sms'] });
    const rows = await t.db.select().from(notifications).orderBy(notifications.destination);
    expect(rows.map((r) => [r.destination, r.status, r.skipReason])).toEqual([
      ['+13055550111', 'skipped', 'no_sms_consent'],
      ['+13055550112', 'queued', null],
    ]);
  });

  it('uses the portal user language, phone and consent', async () => {
    const c = await t.customer({ language: 'en', smsConsent: false });
    const pu = await t.portalUser(c.id, { language: 'es', smsConsent: true, phone: '+17865550123', email: 'pu@example.com' });
    await notify(t.db, { key: 'registration_approved', portalUserId: pu.id, vars: { customerName: 'Luis', link: 'https://app.example.com' } });
    const rows = await rowsFor(c.id);
    expect(byChannel(rows, 'sms')[0]).toMatchObject({ status: 'queued', destination: '+17865550123', language: 'es' });
    expect(byChannel(rows, 'email')[0]).toMatchObject({ status: 'queued', destination: 'pu@example.com' });
  });

  it('sends push to the phones of the customer active portal users', async () => {
    const c = await t.customer({ smsConsent: true });
    const pu = await t.portalUser(c.id);
    const pending = await t.portalUser(c.id, { status: 'pending' });
    await t.db.insert(pushDevices).values([
      { subjectType: 'portal', subjectId: pu.id, platform: 'ios', token: 'a'.repeat(64) },
      { subjectType: 'portal', subjectId: pu.id, platform: 'android', token: `fcm:${'b'.repeat(60)}` },
      { subjectType: 'portal', subjectId: pending.id, platform: 'ios', token: 'c'.repeat(64) },
    ]);
    await notify(t.db, { key: 'tech_en_route', customerId: c.id, vars: { technicianName: 'Carlos' }, dedupeKey: 'enroute:1' });
    const push = byChannel(await rowsFor(c.id), 'push');
    expect(push.map((p) => p.destination).sort()).toEqual(['a'.repeat(64), `fcm:${'b'.repeat(60)}`]);
    expect(push[0]).toMatchObject({ subject: 'Carlos is on the way', status: 'queued' });
    // Dedupe works per device too.
    const again = await queueNotification(t.db, { key: 'tech_en_route', customerId: c.id, vars: {}, dedupeKey: 'enroute:1' });
    expect(again.duplicates).toBe(4);
  });

  it('does not queue push without a registered phone unless asked for only push', async () => {
    const c = await t.customer({ smsConsent: true });
    await notify(t.db, { key: 'job_completed', customerId: c.id, vars: {} });
    expect(byChannel(await rowsFor(c.id), 'push')).toHaveLength(0);
    await notify(t.db, { key: 'job_completed', customerId: c.id, vars: {}, channels: ['push'] });
    expect(byChannel(await rowsFor(c.id), 'push')[0]).toMatchObject({ status: 'skipped', skipReason: 'no_push_device' });
  });

  it('sends staff messages by email by default', async () => {
    await notify(t.db, { key: 'staff_invite', to: { email: 'Tech@IASflorida.com', phone: '+13055550177' }, vars: { link: 'https://team.example.com/i/abc' } });
    const rows = await t.db.select().from(notifications);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: 'email', destination: 'tech@iasflorida.com', status: 'queued' });
  });

  it('records a skipped row when the customer does not exist', async () => {
    const result = await queueNotification(t.db, {
      key: 'job_scheduled',
      customerId: '00000000-0000-4000-8000-000000000000',
      vars: {},
    });
    expect(result.skipped).toBeGreaterThan(0);
    const rows = await t.db.select().from(notifications);
    expect(rows.every((r) => r.skipReason === 'recipient_not_found' && r.customerId === null)).toBe(true);
  });
});

describe('quiet hours', () => {
  const tz = 'America/New_York';

  it('holds non-urgent texts until 8 AM local', async () => {
    const c = await t.customer({ smsConsent: true });
    const lateEvening = new Date('2026-12-02T03:30:00Z'); // Dec 1, 10:30 PM in Miami
    await notify(t.db, { key: 'invoice_sent', customerId: c.id, vars: {}, sendAfter: lateEvening });
    const rows = await rowsFor(c.id);
    const sms = byChannel(rows, 'sms')[0]!;
    expect(toLocal(sms.sendAfter, tz)).toMatchObject({ date: '2026-12-02', minutes: 8 * 60 });
    expect(byChannel(rows, 'email')[0]!.sendAfter.toISOString()).toBe(lateEvening.toISOString());
  });

  it('moves early-morning texts to 8 AM the same day and leaves urgent ones alone', () => {
    const early = new Date('2026-12-01T11:00:00Z'); // 6 AM local
    expect(toLocal(smsSendTime('job_scheduled', early, tz), tz)).toMatchObject({ date: '2026-12-01', minutes: 480 });
    expect(smsSendTime('tech_en_route', early, tz)).toBe(early);
    expect(smsSendTime('login_code', early, tz)).toBe(early);
    expect(smsSendTime('payment_receipt', early, tz)).toBe(early);
    const noon = new Date('2026-12-01T17:00:00Z');
    expect(smsSendTime('job_scheduled', noon, tz)).toBe(noon);
    // 8 PM is still allowed, 9 PM is not (summer time too).
    expect(smsSendTime('job_scheduled', new Date('2026-07-01T00:30:00Z'), tz).toISOString()).toBe('2026-07-01T00:30:00.000Z');
    expect(toLocal(smsSendTime('job_scheduled', new Date('2026-07-01T01:05:00Z'), tz), tz)).toMatchObject({ date: '2026-07-01', minutes: 480 });
  });

  it('sends login codes at night immediately', async () => {
    const night = new Date('2026-12-02T05:00:00Z');
    await notify(t.db, { key: 'login_code', to: { phone: '+13055550100' }, vars: { code: '123456' }, sendAfter: night });
    const [row] = await t.db.select().from(notifications).where(and(eq(notifications.key, 'login_code')));
    expect(row!.sendAfter.toISOString()).toBe(night.toISOString());
  });
});
