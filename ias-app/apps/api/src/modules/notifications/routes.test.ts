import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { NotificationDto, NotificationTemplateDto, Page } from '@ias/shared';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { auditLog, notifications, notificationTemplates, pushDevices } from '../../db/schema';
import { notify } from './service';

let t: TestContext;
beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

const base = '/api/v1/team/notification-templates';

describe('template admin', () => {
  it('lists every message in both languages with defaults merged', async () => {
    const owner = await t.staff('owner');
    const res = await t.app.inject({ method: 'GET', url: base, headers: owner.headers });
    expect(res.statusCode).toBe(200);
    const items = res.json().items as NotificationTemplateDto[];
    const sms = items.find((i) => i.key === 'job_scheduled' && i.channel === 'sms' && i.language === 'es')!;
    expect(sms).toMatchObject({ enabled: true, customized: false, subject: null, limits: { maxSmsSegments: 2 } });
    expect(sms.variables).toEqual(expect.arrayContaining(['customerName', 'date', 'window', 'companyPhone']));
    expect(items.filter((i) => i.key === 'login_code').map((i) => i.channel)).not.toContain('push');
    expect(items.length).toBeGreaterThan(90);
  });

  it('requires templates.manage (owner) and a session', async () => {
    const dispatcher = await t.staff('dispatcher');
    expect((await t.app.inject({ method: 'GET', url: base, headers: dispatcher.headers })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: base })).statusCode).toBe(401);
    const tech = await t.staff('technician');
    const put = await t.app.inject({
      method: 'PUT',
      url: `${base}/job_completed/sms/en`,
      headers: tech.headers,
      payload: { body: 'IAS Florida: x. Reply STOP to opt out.', enabled: true },
    });
    expect(put.statusCode).toBe(403);
  });

  it('saves an edit, uses it for new messages and audits it', async () => {
    const owner = await t.staff('owner');
    const body = '{{companyName}}: Thanks {{customerName}}! Visit {{jobNumber}} is done. Reply STOP to opt out.';
    const res = await t.app.inject({ method: 'PUT', url: `${base}/job_completed/sms/en`, headers: owner.headers, payload: { body, enabled: true } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ body, customized: true, enabled: true });
    const c = await t.customer({ smsConsent: true });
    await notify(t.db, { key: 'job_completed', customerId: c.id, vars: { customerName: 'Ana', jobNumber: 'J-1001' } });
    const [sms] = await t.db.select().from(notifications).where(eq(notifications.channel, 'sms'));
    expect(sms!.body).toBe('IAS Florida: Thanks Ana! Visit J-1001 is done. Reply STOP to opt out.');
    const [entry] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'notification_template.updated'));
    expect(entry!.metadata).toMatchObject({ key: 'job_completed', channel: 'sms', language: 'en', enabled: true });
  });

  it('rejects unknown placeholders, a missing STOP line and bad parameters', async () => {
    const owner = await t.staff('owner');
    const unknown = await t.app.inject({
      method: 'PUT',
      url: `${base}/job_completed/sms/en`,
      headers: owner.headers,
      payload: { body: 'IAS Florida: {{price}} Reply STOP to opt out.', enabled: true },
    });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().error.fields.body[0]).toContain('{{price}}');
    const noStop = await t.app.inject({ method: 'PUT', url: `${base}/job_completed/sms/en`, headers: owner.headers, payload: { body: 'IAS Florida: done', enabled: true } });
    expect(noStop.statusCode).toBe(400);
    expect(noStop.json().error.fields.body[0]).toContain('STOP');
    const badKey = await t.app.inject({ method: 'PUT', url: `${base}/nope/sms/en`, headers: owner.headers, payload: { body: 'x', enabled: true } });
    expect(badKey.statusCode).toBe(400);
    const noPush = await t.app.inject({ method: 'PUT', url: `${base}/login_code/push/en`, headers: owner.headers, payload: { subject: 'x', body: '{{code}}', enabled: true } });
    expect(noPush.statusCode).toBe(404);
    const extra = await t.app.inject({ method: 'PUT', url: `${base}/job_completed/email/en`, headers: owner.headers, payload: { subject: 'x', body: 'y', enabled: true, html: '<b>' } });
    expect(extra.statusCode).toBe(400);
  });

  it('resets to the default text but keeps a message that is off, off', async () => {
    const owner = await t.staff('owner');
    await t.app.inject({
      method: 'PUT',
      url: `${base}/invoice_sent/email/es`,
      headers: owner.headers,
      payload: { subject: 'Factura {{invoiceNumber}}', body: 'Hola {{customerName}}', enabled: false },
    });
    const res = await t.app.inject({ method: 'POST', url: `${base}/invoice_sent/email/es/reset`, headers: owner.headers });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ customized: false, enabled: false, subject: 'Factura {{invoiceNumber}} de {{companyName}}' });

    // Saving the default text switched on is the same as no override at all.
    const dto = res.json() as NotificationTemplateDto;
    const on = await t.app.inject({
      method: 'PUT',
      url: `${base}/invoice_sent/email/es`,
      headers: owner.headers,
      payload: { subject: dto.subject, body: dto.body, enabled: true },
    });
    expect(on.statusCode).toBe(200);
    expect(await t.db.select().from(notificationTemplates)).toHaveLength(0);
  });

  it('turns a whole message off and on in every channel and language', async () => {
    const owner = await t.staff('owner');
    const off = await t.app.inject({ method: 'PUT', url: `${base}/maintenance_due`, headers: owner.headers, payload: { enabled: false } });
    expect(off.statusCode).toBe(200);
    expect((off.json().items as NotificationTemplateDto[]).every((i) => !i.enabled)).toBe(true);
    expect(off.json().items).toHaveLength(6);
    const c = await t.customer({ smsConsent: true });
    await notify(t.db, { key: 'maintenance_due', customerId: c.id, vars: {} });
    expect((await t.db.select().from(notifications)).every((n) => n.skipReason === 'template_disabled')).toBe(true);
    const on = await t.app.inject({ method: 'PUT', url: `${base}/maintenance_due`, headers: owner.headers, payload: { enabled: true } });
    expect((on.json().items as NotificationTemplateDto[]).every((i) => i.enabled && !i.customized)).toBe(true);
    expect(await t.db.select().from(notificationTemplates)).toHaveLength(0);
  });

  it('previews saved and draft text with sample or given values', async () => {
    const owner = await t.staff('owner');
    const saved = await t.app.inject({ method: 'POST', url: `${base}/payment_receipt/email/en/preview`, headers: owner.headers, payload: {} });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ subject: 'Payment received: $1,284.50', sms: null, errors: {} });
    expect(saved.json().html).toContain('<!DOCTYPE html>');

    const draft = await t.app.inject({
      method: 'POST',
      url: `${base}/payment_receipt/sms/es/preview`,
      headers: owner.headers,
      payload: { body: '{{companyName}}: Gracias {{customerName}}, recibimos {{amount}}. {{oops}}', vars: { customerName: 'José' } },
    });
    expect(draft.statusCode).toBe(200);
    expect(draft.json().body).toBe('IAS Florida: Gracias José, recibimos $1,284.50.');
    expect(draft.json().sms).toMatchObject({ encoding: 'GSM-7', segments: 1 });
    expect(Object.keys(draft.json().errors)).toEqual(['body']);
  });

  it('queues a test message to the owner', async () => {
    const owner = await t.staff('owner', { phone: '+17865550100', language: 'es' });
    const sms = await t.app.inject({ method: 'POST', url: `${base}/test`, headers: owner.headers, payload: { key: 'tech_en_route', channel: 'sms' } });
    expect(sms.statusCode).toBe(202);
    expect(sms.json()).toMatchObject({ channel: 'sms', destination: '(786) •••-0100' });
    const email = await t.app.inject({
      method: 'POST',
      url: `${base}/test`,
      headers: owner.headers,
      payload: { key: 'invoice_sent', channel: 'email', language: 'en', to: 'Boss@Example.com' },
    });
    expect(email.statusCode).toBe(202);
    const rows = await t.db.select().from(notifications);
    const emailRow = rows.find((r) => r.channel === 'email')!;
    expect(emailRow).toMatchObject({ destination: 'boss@example.com', status: 'queued', relatedEntityType: 'template_test' });
    expect(emailRow.subject).toBe('[Test] Invoice INV-1023 from IAS Florida');
    expect(rows.find((r) => r.channel === 'sms')!.body).toMatch(/^\[Prueba\] IAS Florida: Carlos va en camino/);

    const push = await t.app.inject({ method: 'POST', url: `${base}/test`, headers: owner.headers, payload: { key: 'tech_en_route', channel: 'push' } });
    expect(push.statusCode).toBe(400);
    const noPhone = await t.staff('owner');
    const bad = await t.app.inject({ method: 'POST', url: `${base}/test`, headers: noPhone.headers, payload: { key: 'tech_en_route', channel: 'sms' } });
    expect(bad.statusCode).toBe(400);
    const dispatcher = await t.staff('dispatcher');
    expect((await t.app.inject({ method: 'POST', url: `${base}/test`, headers: dispatcher.headers, payload: { key: 'tech_en_route', channel: 'sms' } })).statusCode).toBe(403);
  });
});

describe('message history', () => {
  it('pages a customer messages, newest first, hiding codes and push tokens', async () => {
    const dispatcher = await t.staff('dispatcher');
    const c = await t.customer({ smsConsent: true });
    const other = await t.customer({ smsConsent: true });
    const pu = await t.portalUser(c.id);
    await t.db.insert(pushDevices).values({ subjectType: 'portal', subjectId: pu.id, platform: 'ios', token: 'f'.repeat(64) });
    await notify(t.db, { key: 'job_scheduled', customerId: c.id, vars: {} });
    await notify(t.db, { key: 'login_code', portalUserId: pu.id, to: { phone: '+17865550199' }, vars: { code: '999999' } });
    await notify(t.db, { key: 'job_scheduled', customerId: other.id, vars: {} });

    const url = `/api/v1/team/notifications?customerId=${c.id}&limit=2`;
    const first = await t.app.inject({ method: 'GET', url, headers: dispatcher.headers });
    expect(first.statusCode).toBe(200);
    const page1 = first.json() as Page<NotificationDto>;
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).toBeTruthy();
    const page2 = (await t.app.inject({ method: 'GET', url: `${url}&cursor=${page1.nextCursor}`, headers: dispatcher.headers })).json() as Page<NotificationDto>;
    const all = [...page1.items, ...page2.items];
    expect(all).toHaveLength(4);
    expect(new Set(all.map((i) => i.id)).size).toBe(4);
    const login = all.find((i) => i.key === 'login_code')!;
    expect(login.body).not.toContain('999999');
    const push = all.find((i) => i.channel === 'push')!;
    expect(push.destination).toBe('iPhone');
    expect(JSON.stringify(all)).not.toContain('f'.repeat(64));
    expect(all.find((i) => i.channel === 'sms' && i.key === 'job_scheduled')!.destination).toMatch(/^\(305\) 555-/);
  });

  it('validates input and permissions', async () => {
    const owner = await t.staff('owner');
    const tech = await t.staff('technician');
    const c = await t.customer();
    expect((await t.app.inject({ method: 'GET', url: `/api/v1/team/notifications?customerId=${c.id}`, headers: tech.headers })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: `/api/v1/team/notifications?customerId=${c.id}` })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/team/notifications?customerId=nope', headers: owner.headers })).statusCode).toBe(400);
    const missing = await t.app.inject({
      method: 'GET',
      url: '/api/v1/team/notifications?customerId=00000000-0000-4000-8000-000000000000',
      headers: owner.headers,
    });
    expect(missing.statusCode).toBe(404);
    expect((await t.app.inject({ method: 'GET', url: `/api/v1/team/notifications?customerId=${c.id}&cursor=bad`, headers: owner.headers })).statusCode).toBe(400);
  });
});

describe('push devices', () => {
  const iosToken = 'a1'.repeat(32);

  it('registers, moves and removes a staff device', async () => {
    const tech = await t.staff('technician');
    const res = await t.app.inject({ method: 'POST', url: '/api/v1/team/push-devices', headers: tech.headers, payload: { platform: 'ios', token: iosToken } });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ platform: 'ios' });
    expect(JSON.stringify(res.json())).not.toContain(iosToken);

    // Same phone, another person signs in: the token moves.
    const other = await t.staff('technician');
    await t.app.inject({ method: 'POST', url: '/api/v1/team/push-devices', headers: other.headers, payload: { platform: 'ios', token: iosToken } });
    const rows = await t.db.select().from(pushDevices);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.subjectId).toBe(other.id);

    // The first person can't remove it any more; the owner of the token can.
    await t.app.inject({ method: 'DELETE', url: `/api/v1/team/push-devices/${iosToken}`, headers: tech.headers });
    expect(await t.db.select().from(pushDevices)).toHaveLength(1);
    const del = await t.app.inject({ method: 'DELETE', url: `/api/v1/team/push-devices/${iosToken}`, headers: other.headers });
    expect(del.statusCode).toBe(204);
    expect(await t.db.select().from(pushDevices)).toHaveLength(0);
  });

  it('never moves a device token between the staff app and the client app', async () => {
    const tech = await t.staff('technician');
    const token = 'b2'.repeat(32);
    const staffRes = await t.app.inject({ method: 'POST', url: '/api/v1/team/push-devices', headers: tech.headers, payload: { platform: 'ios', token } });
    expect(staffRes.statusCode).toBe(201);
    const c = await t.customer();
    const pu = await t.portalUser(c.id);
    const hijack = await t.app.inject({ method: 'POST', url: '/api/v1/portal/push-devices', headers: pu.headers, payload: { platform: 'ios', token } });
    expect(hijack.statusCode).toBe(409);
    const rows = await t.db.select().from(pushDevices);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ subjectType: 'staff', subjectId: tech.id });
  });

  it('registers portal devices for approved customers only', async () => {
    const c = await t.customer();
    const pu = await t.portalUser(c.id);
    const ok = await t.app.inject({ method: 'POST', url: '/api/v1/portal/push-devices', headers: pu.headers, payload: { platform: 'android', token: `fcm-${'x'.repeat(100)}` } });
    expect(ok.statusCode).toBe(201);
    const pending = await t.portalUser(null);
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/portal/push-devices', headers: pending.headers, payload: { platform: 'ios', token: iosToken } })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/portal/push-devices', payload: { platform: 'ios', token: iosToken } })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/portal/push-devices', headers: pu.headers, payload: { platform: 'web', token: iosToken } })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/portal/push-devices', headers: pu.headers, payload: { platform: 'ios', token: 'short' } })).statusCode).toBe(400);

    // Another customer can't remove this customer's device.
    const otherCustomer = await t.customer();
    const stranger = await t.portalUser(otherCustomer.id);
    await t.app.inject({ method: 'DELETE', url: `/api/v1/portal/push-devices/fcm-${'x'.repeat(100)}`, headers: stranger.headers });
    expect(await t.db.select().from(pushDevices)).toHaveLength(1);
    const staff = await t.staff('owner');
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/portal/push-devices', headers: staff.headers, payload: { platform: 'ios', token: iosToken } })).statusCode).toBe(401);
  });

  it('keeps at most 10 devices per person', async () => {
    const tech = await t.staff('technician');
    for (let i = 0; i < 12; i++) {
      await t.app.inject({ method: 'POST', url: '/api/v1/team/push-devices', headers: tech.headers, payload: { platform: 'ios', token: `${String(i).padStart(2, '0')}${'c'.repeat(62)}` } });
    }
    expect(await t.db.select().from(pushDevices)).toHaveLength(10);
  });
});
