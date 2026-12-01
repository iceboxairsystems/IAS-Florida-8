import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { setupTestApp, type TestContext } from '../../test/helpers';
import { notifications, pushDevices } from '../db/schema';
import { ProviderError, type Logger, type Providers, type PushMessage } from '../modules/notifications/providers';
import { REDACTED_BODY, notify } from '../modules/notifications/service';
import { MAX_ATTEMPTS, STALE_SENDING_MS, backoffMs, processOutbox } from './outbox';

let t: TestContext;
beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

const silent: Logger = { info: () => {}, warn: () => {}, error: () => {} };
/** Noon in Miami: outside quiet hours. */
const NOON = () => new Date('2026-12-01T17:00:00Z');

interface Sent {
  channel: string;
  to: string;
  body: string;
  html?: string | null;
}

function fakeProviders(behavior: { fail?: (n: number) => Error | null; delayMs?: number } = {}) {
  const sent: Sent[] = [];
  const push: PushMessage[] = [];
  let calls = 0;
  const run = async (record: Sent) => {
    calls += 1;
    if (behavior.delayMs) await new Promise((r) => setTimeout(r, behavior.delayMs));
    const err = behavior.fail?.(calls) ?? null;
    if (err) throw err;
    sent.push(record);
    return { providerMessageId: `msg-${calls}` };
  };
  const providers: Providers = {
    sms: { name: 'fake', send: (m) => run({ channel: 'sms', to: m.to, body: m.body }) },
    email: { name: 'fake', send: (m) => run({ channel: 'email', to: m.to, body: m.text, html: m.html }) },
    push: {
      name: 'fake',
      send: async (m) => {
        push.push(m);
        return run({ channel: 'push', to: m.token, body: m.body });
      },
    },
  };
  return { providers, sent, push, calls: () => calls };
}

async function queueOne(overrides: { smsConsent?: boolean } = {}) {
  const c = await t.customer({ smsConsent: overrides.smsConsent ?? true });
  await notify(t.db, { key: 'invoice_sent', customerId: c.id, vars: { amount: '$10.00' }, channels: ['sms'], sendAfter: new Date('2026-12-01T16:00:00Z') });
  const [row] = await t.db.select().from(notifications);
  return row!;
}

describe('processOutbox', () => {
  it('sends due messages and records the provider id', async () => {
    const c = await t.customer({ smsConsent: true });
    await notify(t.db, { key: 'invoice_sent', customerId: c.id, vars: { amount: '$10.00' }, sendAfter: new Date('2026-12-01T16:00:00Z') });
    const fake = fakeProviders();
    const result = await processOutbox({ db: t.db, providers: fake.providers, log: silent }, { now: NOON });
    expect(result).toMatchObject({ sent: 2, failed: 0, retried: 0 });
    const rows = await t.db.select().from(notifications);
    expect(rows.every((r) => r.status === 'sent' && r.sentAt && r.providerMessageId?.startsWith('msg-'))).toBe(true);
    expect(fake.sent.find((s) => s.channel === 'email')!.html).toContain('<!DOCTYPE html>');
    expect(fake.sent.find((s) => s.channel === 'sms')!.body).toContain('Reply STOP to opt out.');
    // Nothing left: a second run sends nothing.
    expect((await processOutbox({ db: t.db, providers: fake.providers, log: silent }, { now: NOON })).sent).toBe(0);
    expect(fake.sent).toHaveLength(2);
  });

  it('leaves messages that are not due yet', async () => {
    await queueOne();
    const fake = fakeProviders();
    const result = await processOutbox({ db: t.db, providers: fake.providers, log: silent }, { now: () => new Date('2026-12-01T15:00:00Z') });
    expect(result.sent).toBe(0);
    expect((await t.db.select().from(notifications))[0]!.status).toBe('queued');
  });

  it('retries temporary failures with backoff, then fails after the last attempt', async () => {
    await queueOne();
    const fake = fakeProviders({ fail: () => new ProviderError('Twilio 503: unavailable') });
    let now = NOON();
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const result = await processOutbox({ db: t.db, providers: fake.providers, log: silent }, { now: () => now });
      const [row] = await t.db.select().from(notifications);
      expect(row!.attempts).toBe(attempt);
      expect(row!.lastError).toBe('Twilio 503: unavailable');
      if (attempt < MAX_ATTEMPTS) {
        expect(result.retried).toBe(1);
        expect(row!.status).toBe('queued');
        expect(row!.sendAfter.getTime()).toBe(now.getTime() + backoffMs(attempt));
        now = new Date(row!.sendAfter.getTime() + 1000);
      } else {
        expect(result.failed).toBe(1);
        expect(row!.status).toBe('failed');
      }
    }
    expect(fake.calls()).toBe(MAX_ATTEMPTS);
    expect(backoffMs(1)).toBe(60_000);
    expect(backoffMs(4)).toBe(480_000);
    expect(backoffMs(20)).toBe(30 * 60_000);
  });

  it('fails permanent errors at once', async () => {
    await queueOne();
    const fake = fakeProviders({ fail: () => new ProviderError('Twilio 400 (code 21211): invalid To', { permanent: true }) });
    const result = await processOutbox({ db: t.db, providers: fake.providers, log: silent }, { now: NOON });
    expect(result.failed).toBe(1);
    expect((await t.db.select().from(notifications))[0]).toMatchObject({ status: 'failed', attempts: 1 });
  });

  it('never sends a message twice, even with two workers at once', async () => {
    const c = await t.customer({ smsConsent: true });
    for (let i = 0; i < 12; i++) {
      await notify(t.db, { key: 'job_completed', customerId: c.id, vars: { jobNumber: `J-${i}` }, sendAfter: new Date('2026-12-01T16:00:00Z') });
    }
    const fake = fakeProviders({ delayMs: 15 });
    const deps = { db: t.db, providers: fake.providers, log: silent };
    const [a, b] = await Promise.all([processOutbox(deps, { now: NOON, batchSize: 4 }), processOutbox(deps, { now: NOON, batchSize: 4 })]);
    expect(a.sent + b.sent).toBe(24);
    expect(fake.sent).toHaveLength(24);
    const ids = fake.sent.map((s) => `${s.channel}:${s.body}`);
    expect(new Set(ids).size).toBe(24);
    expect((await t.db.select().from(notifications)).every((r) => r.status === 'sent')).toBe(true);
  });

  it('marks a message stuck in "sending" as failed instead of sending it again', async () => {
    const row = await queueOne();
    await t.db
      .update(notifications)
      .set({ status: 'sending', updatedAt: new Date(NOON().getTime() - STALE_SENDING_MS - 1000) })
      .where(eq(notifications.id, row.id));
    const fake = fakeProviders();
    const result = await processOutbox({ db: t.db, providers: fake.providers, log: silent }, { now: NOON });
    expect(result.recovered).toBe(1);
    expect(fake.sent).toHaveLength(0);
    expect((await t.db.select().from(notifications))[0]).toMatchObject({ status: 'failed' });
  });

  it('holds non-urgent texts found at night until 8 AM, but sends urgent ones', async () => {
    const c = await t.customer({ smsConsent: true });
    const evening = new Date('2026-12-02T01:30:00Z'); // 8:30 PM in Miami
    await notify(t.db, { key: 'invoice_sent', customerId: c.id, vars: {}, channels: ['sms'], sendAfter: evening });
    await notify(t.db, { key: 'tech_en_route', customerId: c.id, vars: {}, channels: ['sms'], sendAfter: evening });
    const fake = fakeProviders();
    const lateNight = () => new Date('2026-12-02T03:00:00Z'); // 10 PM: worker was down, catching up
    const result = await processOutbox({ db: t.db, providers: fake.providers, log: silent }, { now: lateNight });
    expect(result).toMatchObject({ sent: 1, deferred: 1 });
    const invoice = (await t.db.select().from(notifications).where(eq(notifications.key, 'invoice_sent')))[0]!;
    expect(invoice).toMatchObject({ status: 'queued', attempts: 0 });
    expect(invoice.sendAfter.toISOString()).toBe('2026-12-02T13:00:00.000Z');
  });

  it('scrubs login codes once sent', async () => {
    await notify(t.db, { key: 'login_code', to: { email: 'a@example.com' }, vars: { code: '654321' }, sendAfter: new Date('2026-12-01T16:00:00Z') });
    const fake = fakeProviders();
    await processOutbox({ db: t.db, providers: fake.providers, log: silent }, { now: NOON });
    expect(fake.sent[0]!.body).toContain('654321');
    const [row] = await t.db.select().from(notifications);
    expect(row).toMatchObject({ status: 'sent', body: REDACTED_BODY, htmlBody: null });
  });

  it('sends push to registered devices and handles dead tokens and missing configuration', async () => {
    const c = await t.customer({ smsConsent: false, email: null });
    const pu = await t.portalUser(c.id);
    await t.db.insert(pushDevices).values([
      { subjectType: 'portal', subjectId: pu.id, platform: 'ios', token: 'a'.repeat(64) },
      { subjectType: 'portal', subjectId: pu.id, platform: 'android', token: `fcm-${'b'.repeat(60)}` },
    ]);
    await notify(t.db, { key: 'tech_en_route', customerId: c.id, vars: { technicianName: 'Ana' }, sendAfter: new Date('2026-12-01T16:00:00Z'), related: { type: 'job', id: c.propertyId } });
    const fake = fakeProviders();
    fake.providers.push = {
      name: 'fake',
      async send(m) {
        if (m.platform === 'android') throw new ProviderError('Firebase 404 UNREGISTERED', { invalidToken: true, permanent: true });
        expect(m).toMatchObject({ app: 'client', title: 'Ana is on the way', data: { key: 'tech_en_route', relatedType: 'job' } });
        return { providerMessageId: 'apns-1' };
      },
    };
    const result = await processOutbox({ db: t.db, providers: fake.providers, log: silent }, { now: NOON });
    expect(result).toMatchObject({ sent: 1, failed: 1 });
    const devices = await t.db.select().from(pushDevices);
    expect(devices.map((d) => d.platform)).toEqual(['ios']);

    await notify(t.db, { key: 'job_completed', customerId: c.id, vars: {}, channels: ['push'], sendAfter: new Date('2026-12-01T16:00:00Z') });
    fake.providers.push = { name: 'off', send: async () => Promise.reject(new ProviderError('Push notifications are turned off', { notConfigured: true })) };
    const r2 = await processOutbox({ db: t.db, providers: fake.providers, log: silent }, { now: NOON });
    expect(r2.skipped).toBe(1);
    const [skipped] = await t.db.select().from(notifications).where(eq(notifications.key, 'job_completed'));
    expect(skipped).toMatchObject({ status: 'skipped', skipReason: 'push_not_configured' });
  });

  it('skips push for a device that was unregistered after queueing', async () => {
    const c = await t.customer();
    const pu = await t.portalUser(c.id);
    await t.db.insert(pushDevices).values({ subjectType: 'portal', subjectId: pu.id, platform: 'ios', token: 'd'.repeat(64) });
    await notify(t.db, { key: 'job_completed', customerId: c.id, vars: {}, channels: ['push'], sendAfter: new Date('2026-12-01T16:00:00Z') });
    await t.db.delete(pushDevices);
    const fake = fakeProviders();
    await processOutbox({ db: t.db, providers: fake.providers, log: silent }, { now: NOON });
    expect((await t.db.select().from(notifications))[0]).toMatchObject({ status: 'skipped', skipReason: 'device_unregistered' });
    expect(fake.push).toHaveLength(0);
  });
});
