import { describe, expect, it } from 'vitest';
import { notificationPath, safeAppPath } from './paths';

const ID = '3f1c2a4e-9b7d-4c1e-8a2b-0123456789ab';

describe('notification paths', () => {
  it('opens in-app paths only', () => {
    expect(notificationPath({ key: 'invoice_sent', path: `/invoices/${ID}` })).toBe(`/invoices/${ID}`);
    expect(safeAppPath('/billing?tab=bills')).toBe('/billing?tab=bills');
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil', 'invoices/1', 'javascript:alert(1)', undefined]) {
      expect(safeAppPath(bad)).toBeNull();
    }
    expect(notificationPath(null)).toBeNull();
  });
});
