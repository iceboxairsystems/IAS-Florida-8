import { generateKeyPairSync, verify as cryptoVerify } from 'node:crypto';
import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { testConfig } from '../../../test/helpers';
import { createProviders, createPushProvider, ProviderError, type FetchLike, type Logger } from './providers';
import { createApnsSender, createFcmSender, decodeSecretText } from './providers/push';
import { createTwilioSms } from './providers/twilio';

const silent: Logger = { info: () => {}, warn: () => {}, error: () => {} };

function fakeFetch(responses: { status: number; body: unknown }[]) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fn: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const next = responses.shift() ?? { status: 500, body: {} };
    return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'content-type': 'application/json' } });
  };
  return { fn, calls };
}

describe('Twilio SMS provider', () => {
  it('posts the message through the Messaging Service with Basic auth', async () => {
    const f = fakeFetch([{ status: 201, body: { sid: 'SM0123' } }]);
    const sms = createTwilioSms({ accountSid: 'AC1', authToken: 'tok', messagingServiceSid: 'MG1', fetch: f.fn });
    expect(await sms.send({ to: '+13055550100', body: 'Hola ¿qué tal?' })).toEqual({ providerMessageId: 'SM0123' });
    const call = f.calls[0]!;
    expect(call.url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json');
    expect((call.init!.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('AC1:tok').toString('base64')}`);
    const form = new URLSearchParams(String(call.init!.body));
    expect(Object.fromEntries(form)).toEqual({ To: '+13055550100', Body: 'Hola ¿qué tal?', MessagingServiceSid: 'MG1' });
  });

  it('uses the From number when there is no Messaging Service', async () => {
    const f = fakeFetch([{ status: 201, body: { sid: 'SM1' } }]);
    await createTwilioSms({ accountSid: 'AC1', authToken: 'tok', fromNumber: '+17865550000', fetch: f.fn }).send({ to: '+13055550100', body: 'x' });
    expect(new URLSearchParams(String(f.calls[0]!.init!.body)).get('From')).toBe('+17865550000');
  });

  it('classifies errors as permanent or worth retrying', async () => {
    const f = fakeFetch([
      { status: 400, body: { code: 21610, message: 'Attempt to send to unsubscribed recipient' } },
      { status: 429, body: { code: 20429, message: 'Too Many Requests' } },
      { status: 503, body: {} },
    ]);
    const sms = createTwilioSms({ accountSid: 'AC1', authToken: 'tok', messagingServiceSid: 'MG1', fetch: f.fn });
    const e1 = (await sms.send({ to: '+1', body: 'x' }).catch((e: unknown) => e)) as ProviderError;
    expect(e1).toMatchObject({ permanent: true, message: expect.stringContaining('21610') });
    const e2 = (await sms.send({ to: '+1', body: 'x' }).catch((e: unknown) => e)) as ProviderError;
    expect(e2.permanent).toBe(false);
    const e3 = (await sms.send({ to: '+1', body: 'x' }).catch((e: unknown) => e)) as ProviderError;
    expect(e3.permanent).toBe(false);
    const network: FetchLike = async () => Promise.reject(new Error('ECONNRESET'));
    const e4 = (await createTwilioSms({ accountSid: 'AC1', authToken: 't', messagingServiceSid: 'MG', fetch: network }).send({ to: '+1', body: 'x' }).catch((e: unknown) => e)) as ProviderError;
    expect(e4).toBeInstanceOf(ProviderError);
    expect(e4.permanent).toBe(false);
  });

  it('refuses to start without credentials', () => {
    expect(() => createTwilioSms({ accountSid: '', authToken: '' })).toThrow(/TWILIO_ACCOUNT_SID/);
    expect(() => createTwilioSms({ accountSid: 'AC', authToken: 't' })).toThrow(/MESSAGING_SERVICE_SID/);
  });
});

describe('provider factory', () => {
  it('uses console providers in development and skips push unless configured', async () => {
    const providers = createProviders(testConfig(), silent);
    expect([providers.sms.name, providers.email.name, providers.push.name]).toEqual(['console', 'console', 'off']);
    await expect(providers.push.send({ token: 't', platform: 'ios', app: 'client', title: 'a', body: 'b', data: {} })).rejects.toMatchObject({
      notConfigured: true,
    });
    const native = createPushProvider(testConfig({ PUSH_PROVIDER: 'native' }), silent);
    await expect(native.send({ token: 't', platform: 'android', app: 'client', title: 'a', body: 'b', data: {} })).rejects.toMatchObject({
      notConfigured: true,
    });
  });

  it('never logs message text from the console provider in production', async () => {
    const lines: object[] = [];
    const log: Logger = { info: (o) => lines.push(o), warn: () => {}, error: () => {} };
    const prod = { ...testConfig(), NODE_ENV: 'production' as const };
    await createProviders(prod, log).sms.send({ to: '+13055550100', body: '123456 is your code' });
    expect(JSON.stringify(lines)).not.toContain('123456');
    expect(JSON.stringify(lines)).not.toContain('5550100');
  });

  it('treats an empty variable as unset', () => {
    expect(testConfig({ PUBLIC_API_URL: '', PUSH_PROVIDER: '' }).PUBLIC_API_URL).toBeUndefined();
  });
});

describe('Firebase (Android) push', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const serviceAccount = {
    project_id: 'ias-test',
    client_email: 'push@ias-test.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };

  it('signs a service-account token, sends and reuses the token', async () => {
    const f = fakeFetch([
      { status: 200, body: { access_token: 'ya29.token', expires_in: 3600 } },
      { status: 200, body: { name: 'projects/ias-test/messages/1' } },
      { status: 200, body: { name: 'projects/ias-test/messages/2' } },
    ]);
    const fcm = createFcmSender({ serviceAccount, fetch: f.fn });
    const msg = { token: 'fcm-token', platform: 'android' as const, app: 'client' as const, title: 'Hi', body: 'There', data: { key: 'job_completed' } };
    expect(await fcm.send(msg)).toEqual({ providerMessageId: 'projects/ias-test/messages/1' });
    await fcm.send(msg);
    expect(f.calls).toHaveLength(3);
    const assertion = new URLSearchParams(String(f.calls[0]!.init!.body)).get('assertion')!;
    const [h, c, s] = assertion.split('.');
    expect(cryptoVerify('RSA-SHA256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(s!, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(c!, 'base64url').toString())).toMatchObject({ iss: serviceAccount.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging' });
    expect(f.calls[1]!.url).toBe('https://fcm.googleapis.com/v1/projects/ias-test/messages:send');
    expect(JSON.parse(String(f.calls[1]!.init!.body))).toMatchObject({ message: { token: 'fcm-token', notification: { title: 'Hi', body: 'There' }, data: { key: 'job_completed' } } });
  });

  it('reports dead tokens', async () => {
    const f = fakeFetch([
      { status: 200, body: { access_token: 't', expires_in: 3600 } },
      { status: 404, body: { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } } },
    ]);
    const err = await createFcmSender({ serviceAccount, fetch: f.fn })
      .send({ token: 'x', platform: 'android', app: 'client', title: 'a', body: 'b', data: {} })
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ invalidToken: true, permanent: true });
  });

  it('accepts the service account as base64', () => {
    expect(decodeSecretText(Buffer.from('{"a":1}').toString('base64'))).toBe('{"a":1}');
    expect(decodeSecretText('-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----')).toBe('-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----');
  });
});

describe('Apple (APNs) push', () => {
  let server: http2.Http2Server | null = null;
  const sessions = new Set<http2.ServerHttp2Session>();
  afterEach(async () => {
    for (const s of sessions) s.destroy();
    sessions.clear();
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = null;
  });

  it('sends over HTTP/2 with an ES256 provider token and the app bundle id', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const seen: { headers: http2.IncomingHttpHeaders; body: string }[] = [];
    server = http2.createServer();
    server.on('session', (s) => sessions.add(s));
    server.on('stream', (stream, headers) => {
      let body = '';
      stream.on('data', (c: Buffer) => (body += c.toString()));
      stream.on('end', () => {
        seen.push({ headers, body });
        const bad = String(headers[':path']).endsWith('/dead');
        stream.respond({ ':status': bad ? 410 : 200, 'apns-id': 'apns-123', 'content-type': 'application/json' });
        stream.end(bad ? JSON.stringify({ reason: 'Unregistered' }) : '');
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as AddressInfo).port;
    const apns = createApnsSender({
      keyId: 'KEY123',
      teamId: 'TEAM123',
      privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      topics: { client: 'com.iasflorida.client', team: 'com.iasflorida.team' },
      origin: `http://127.0.0.1:${port}`,
    });
    const result = await apns.send({ token: 'abcd', platform: 'ios', app: 'team', title: 'On the way', body: 'Carlos', data: { key: 'tech_en_route' } });
    expect(result).toEqual({ providerMessageId: 'apns-123' });
    const req = seen[0]!;
    expect(req.headers[':path']).toBe('/3/device/abcd');
    expect(req.headers['apns-topic']).toBe('com.iasflorida.team');
    expect(req.headers['apns-push-type']).toBe('alert');
    expect(JSON.parse(req.body)).toEqual({ aps: { alert: { title: 'On the way', body: 'Carlos' }, sound: 'default' }, key: 'tech_en_route' });
    const [h, c, s] = String(req.headers.authorization).replace('bearer ', '').split('.');
    expect(JSON.parse(Buffer.from(h!, 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'KEY123' });
    expect(JSON.parse(Buffer.from(c!, 'base64url').toString())).toMatchObject({ iss: 'TEAM123' });
    expect(cryptoVerify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s!, 'base64url'))).toBe(true);

    const dead = await apns.send({ token: 'dead', platform: 'ios', app: 'client', title: 'a', body: 'b', data: {} }).catch((e: unknown) => e);
    expect(dead).toMatchObject({ invalidToken: true, permanent: true });
    expect(seen[1]!.headers['apns-topic']).toBe('com.iasflorida.client');
    apns.close?.();
  });

  it('skips an app without a bundle id', async () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const apns = createApnsSender({ keyId: 'K', teamId: 'T', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), topics: {} });
    await expect(apns.send({ token: 'x', platform: 'ios', app: 'client', title: 'a', body: 'b', data: {} })).rejects.toMatchObject({ notConfigured: true });
  });
});
