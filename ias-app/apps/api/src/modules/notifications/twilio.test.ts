import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { auditLog, customerContacts, customers, notifications, portalUsers } from '../../db/schema';
import { classifyInbound } from './inbound';
import { notify } from './service';
import { computeTwilioSignature, parseForm, validateTwilioSignature } from './twilio-signature';

const AUTH_TOKEN = 'test_twilio_auth_token_0123456789';
const PUBLIC_URL = 'https://api.iasflorida.test';
const PATH = '/api/v1/webhooks/twilio/sms';

let t: TestContext;
beforeAll(async () => {
  t = await setupTestApp({ TWILIO_AUTH_TOKEN: AUTH_TOKEN, PUBLIC_API_URL: PUBLIC_URL });
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

function inbound(params: Record<string, string>, options: { signature?: string; token?: string } = {}) {
  const body = new URLSearchParams(params).toString();
  const signature = options.signature ?? computeTwilioSignature(options.token ?? AUTH_TOKEN, `${PUBLIC_URL}${PATH}`, params);
  return t.app.inject({
    method: 'POST',
    url: PATH,
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signature },
    payload: body,
  });
}

const sms = (from: string, text: string) => ({ MessageSid: 'SM123', AccountSid: 'AC123', From: from, To: '+17863727744', Body: text });

describe('Twilio signature (spec)', () => {
  it("matches Twilio's published examples", () => {
    const url = 'https://mycompany.com/myapp.php?foo=1&bar=2';
    const params = { CallSid: 'CA1234567890ABCDE', Caller: '+14158675309', Digits: '1234', From: '+14158675309', To: '+18005551212' };
    expect(computeTwilioSignature('12345', url, params)).toBe('RSOYDt4T1cUTdK1PDd93/VVr8B8=');
    expect(validateTwilioSignature('12345', 'RSOYDt4T1cUTdK1PDd93/VVr8B8=', url, params)).toBe(true);
    expect(validateTwilioSignature('12345', 'RSOYDt4T1cUTdK1PDd93/VVr8B8=', url, { ...params, Digits: '9999' })).toBe(false);
    expect(validateTwilioSignature('wrong', 'RSOYDt4T1cUTdK1PDd93/VVr8B8=', url, params)).toBe(false);
    expect(validateTwilioSignature('12345', undefined, url, params)).toBe(false);
  });

  it('accepts the URL with or without the default port', () => {
    const params = { Body: 'hi' };
    const sig = computeTwilioSignature('t', 'https://api.example.com:443/hook', params);
    expect(validateTwilioSignature('t', sig, 'https://api.example.com/hook', params)).toBe(true);
  });

  it('parses repeated form fields', () => {
    expect(parseForm('a=1&b=2&a=3')).toEqual({ a: ['1', '3'], b: '2' });
  });
});

describe('keywords', () => {
  it('recognizes opt-out, opt-in and help words in English and Spanish', () => {
    for (const w of ['STOP', 'stop', ' Stop. ', 'STOPALL', 'unsubscribe', 'CANCEL', 'end', 'QUIT', 'Parar', 'BAJA']) expect(classifyInbound(w)).toBe('stop');
    for (const w of ['START', 'unstop', 'Comenzar']) expect(classifyInbound(w)).toBe('start');
    for (const w of ['HELP', 'info', 'Ayuda']) expect(classifyInbound(w)).toBe('help');
    for (const w of ['Please stop by at 3', 'yes', 'ok thanks', '']) expect(classifyInbound(w)).toBe('other');
    expect(classifyInbound('whatever', 'STOP')).toBe('stop');
  });
});

describe('POST /webhooks/twilio/sms', () => {
  it('STOP removes consent everywhere for that phone, cancels queued texts and is audited', async () => {
    const phone = '+13055550142';
    const c = await t.customer({ phone, smsConsent: true });
    const other = await t.customer({ phone: '+13055550143', smsConsent: true });
    const [contact] = await t.db
      .insert(customerContacts)
      .values({ customerId: other.id, name: 'Spouse', phone, smsConsent: true })
      .returning();
    const pu = await t.portalUser(c.id, { phone, smsConsent: true });
    await notify(t.db, { key: 'invoice_sent', customerId: c.id, vars: {} });

    const res = await inbound(sms('(305) 555-0142', 'Stop'));
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/xml');
    expect(res.body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');

    const [cust] = await t.db.select().from(customers).where(eq(customers.id, c.id));
    expect(cust).toMatchObject({ smsConsent: false, smsConsentSource: 'sms_keyword' });
    expect((await t.db.select().from(customerContacts).where(eq(customerContacts.id, contact!.id)))[0]!.smsConsent).toBe(false);
    expect((await t.db.select().from(portalUsers).where(eq(portalUsers.id, pu.id)))[0]!.smsConsent).toBe(false);
    expect((await t.db.select().from(customers).where(eq(customers.id, other.id)))[0]!.smsConsent).toBe(true);

    const [queued] = await t.db.select().from(notifications).where(eq(notifications.channel, 'sms'));
    expect(queued).toMatchObject({ status: 'skipped', skipReason: 'opted_out' });
    const audits = await t.db.select().from(auditLog).where(eq(auditLog.action, 'customer.sms_opt_out'));
    expect(audits.map((a) => a.entityType).sort()).toEqual(['customer', 'customer_contact', 'portal_user']);
    expect(audits[0]!.actorType).toBe('system');

    // New messages are no longer texted.
    await notify(t.db, { key: 'job_completed', customerId: c.id, vars: {} });
    const texts = await t.db.select().from(notifications).where(eq(notifications.key, 'job_completed'));
    expect(texts.find((n) => n.channel === 'sms')).toMatchObject({ status: 'skipped', skipReason: 'no_sms_consent' });
  });

  it('START gives consent back', async () => {
    const c = await t.customer({ phone: '+13055550150', smsConsent: false });
    const res = await inbound(sms('+13055550150', 'START'));
    expect(res.statusCode).toBe(200);
    expect((await t.db.select().from(customers).where(eq(customers.id, c.id)))[0]).toMatchObject({ smsConsent: true });
    expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'customer.sms_opt_in'))).toHaveLength(1);
  });

  it('honors Twilio Advanced Opt-Out (OptOutType)', async () => {
    const c = await t.customer({ phone: '+13055550151', smsConsent: true });
    await inbound({ ...sms('+13055550151', 'Arrêter'), OptOutType: 'STOP' });
    expect((await t.db.select().from(customers).where(eq(customers.id, c.id)))[0]!.smsConsent).toBe(false);
  });

  it('HELP replies with the company name and phone, in the customer language', async () => {
    await t.customer({ phone: '+13055550160', language: 'es' });
    const res = await inbound(sms('+13055550160', 'AYUDA'));
    expect(res.body).toContain('<Message>IAS Florida: avisos de tu servicio de aire acondicionado. Llama al (786) 372-7744');
    expect(res.body).toContain('Responde STOP');
    const unknown = await inbound(sms('+13055550161', 'help'));
    expect(unknown.body).toContain('Call (786) 372-7744');
    expect(unknown.body).toContain('Llama al (786) 372-7744');
  });

  it('answers other replies once with a "call us" message', async () => {
    await t.customer({ phone: '+13055550170', language: 'en' });
    const first = await inbound(sms('+13055550170', 'Can you come at 3 instead?'));
    expect(first.body).toContain("This number doesn&apos;t receive replies. Please call us at (786) 372-7744.");
    const second = await inbound(sms('+13055550170', 'Hello?'));
    expect(second.body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
  });

  it('rejects a missing or wrong signature', async () => {
    const c = await t.customer({ phone: '+13055550180', smsConsent: true });
    expect((await inbound(sms('+13055550180', 'STOP'), { signature: 'bogus' })).statusCode).toBe(403);
    expect((await inbound(sms('+13055550180', 'STOP'), { token: 'another-token' })).statusCode).toBe(403);
    const noHeader = await t.app.inject({
      method: 'POST',
      url: PATH,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams(sms('+13055550180', 'STOP')).toString(),
    });
    expect(noHeader.statusCode).toBe(403);
    expect((await t.db.select().from(customers).where(eq(customers.id, c.id)))[0]!.smsConsent).toBe(true);
  });

  it('is unavailable when Twilio is not configured', async () => {
    const bare = await setupTestApp();
    try {
      const res = await bare.app.inject({
        method: 'POST',
        url: PATH,
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': 'x' },
        payload: 'From=%2B13055550100&Body=STOP',
      });
      expect(res.statusCode).toBe(503);
    } finally {
      await bare.close();
    }
  });
});
