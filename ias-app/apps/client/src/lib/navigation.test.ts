import { describe, expect, it } from 'vitest';
import { canGoBack } from './navigation';

describe('canGoBack', () => {
  it('is true only when the router has an earlier entry in this app', () => {
    expect(canGoBack({ idx: 2, key: 'abc' })).toBe(true);
    expect(canGoBack({ idx: 0, key: 'first' })).toBe(false);
    expect(canGoBack(null)).toBe(false);
    expect(canGoBack(undefined)).toBe(false);
    expect(canGoBack({})).toBe(false);
  });
});
