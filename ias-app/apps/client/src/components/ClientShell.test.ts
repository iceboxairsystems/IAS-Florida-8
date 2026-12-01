import { describe, expect, it } from 'vitest';
import { navIdFor } from './ClientShell';

describe('navIdFor', () => {
  it('keeps phones on the four tabs and desktop on the exact item', () => {
    expect(navIdFor('/', false)).toBe('home');
    expect(navIdFor('/invoices/abc/pay', false)).toBe('billing');
    expect(navIdFor('/payment-methods', false)).toBe('billing');
    expect(navIdFor('/payment-methods', true)).toBe('payment-methods');
    expect(navIdFor('/equipment/x', false)).toBe('home');
    expect(navIdFor('/equipment/x', true)).toBe('my-home');
    expect(navIdFor('/request', true)).toBe('visits');
    expect(navIdFor('/account', false)).toBe('account');
  });
});
