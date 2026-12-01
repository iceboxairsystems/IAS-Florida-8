/** `data.path` in push payloads: the screen each app opens when the notification is tapped. */
import { describe, expect, it } from 'vitest';
import { createNativePush, deepLinkPath, withDeepLink } from './push';
import type { PushMessage, PushProvider } from './types';

const ID = '3f1c2a4e-9b7d-4c1e-8a2b-0123456789ab';

describe('deepLinkPath', () => {
  it('maps records to client app screens', () => {
    expect(deepLinkPath('client', { key: 'job_scheduled', relatedType: 'job', relatedId: ID })).toBe(`/visits/${ID}`);
    expect(deepLinkPath('client', { key: 'estimate_sent', relatedType: 'estimate', relatedId: ID })).toBe(`/estimates/${ID}`);
    expect(deepLinkPath('client', { key: 'invoice_sent', relatedType: 'invoice', relatedId: ID })).toBe(`/invoices/${ID}`);
    expect(deepLinkPath('client', { key: 'payment_receipt', relatedType: 'payment', relatedId: ID })).toBe('/payments');
    expect(deepLinkPath('client', { key: 'membership_started', relatedType: 'membership', relatedId: ID })).toBe(`/memberships/${ID}`);
    expect(deepLinkPath('client', { key: 'maintenance_due' })).toBe('/membership');
  });

  it('maps records to team app screens', () => {
    expect(deepLinkPath('team', { key: 'x', relatedType: 'job', relatedId: ID })).toBe(`/jobs/${ID}`);
    expect(deepLinkPath('team', { key: 'x', relatedType: 'portal_user', relatedId: ID })).toBe('/registrations');
  });

  it('gives nothing for unknown records or ids that are not UUIDs', () => {
    expect(deepLinkPath('client', { key: 'x', relatedType: 'staff_user', relatedId: ID })).toBeNull();
    expect(deepLinkPath('client', { key: 'x', relatedType: 'job', relatedId: '../../evil' })).toBeNull();
    expect(deepLinkPath('team', { key: 'test' })).toBeNull();
  });
});

describe('native push payloads', () => {
  it('carry the path to the platform sender', async () => {
    const sent: PushMessage[] = [];
    const fake: PushProvider = {
      name: 'fake',
      async send(message) {
        sent.push(message);
        return { providerMessageId: 'ok' };
      },
    };
    const push = createNativePush({ ios: fake, android: fake });
    await push.send({
      token: 't',
      platform: 'android',
      app: 'client',
      title: 'Bill',
      body: 'New bill',
      data: { key: 'invoice_sent', notificationId: 'n1', relatedType: 'invoice', relatedId: ID },
    });
    expect(sent[0]!.data).toEqual({
      key: 'invoice_sent',
      notificationId: 'n1',
      relatedType: 'invoice',
      relatedId: ID,
      path: `/invoices/${ID}`,
    });
    const untouched = { token: 't', platform: 'ios' as const, app: 'team' as const, title: 'a', body: 'b', data: { key: 'test' } };
    expect(withDeepLink(untouched)).toBe(untouched);
  });
});
