import { describe, expect, it } from 'vitest';
import { centsToInput, checkOfflineAmount, parseMoneyInput } from './money';

describe('money input', () => {
  it.each([
    ['105.93', 10593],
    ['$1,050', 105000],
    ['1050.5', 105050],
    ['105.', 10500],
    ['.5', 50],
    [' 20 ', 2000],
    ['0', 0],
  ])('parses %j as %d cents', (text, cents) => {
    expect(parseMoneyInput(text)).toBe(cents);
  });

  it.each(['', '$', 'abc', '1.234', '-5', '1e3', '12.3.4', '1234567890'])('rejects %j', (text) => {
    expect(parseMoneyInput(text)).toBeNull();
  });

  it('formats cents for editing without float drift', () => {
    expect(centsToInput(10593)).toBe('105.93');
    expect(centsToInput(5)).toBe('0.05');
    expect(centsToInput(100000)).toBe('1000.00');
    expect(parseMoneyInput(centsToInput(33333))).toBe(33333);
  });

  it('checks offline amounts against the balance', () => {
    expect(checkOfflineAmount('120', 12000)).toEqual({ cents: 12000, problem: null });
    expect(checkOfflineAmount('50', 12000)).toEqual({ cents: 5000, problem: null });
    expect(checkOfflineAmount('0', 12000).problem).toBe('zero');
    expect(checkOfflineAmount('120.01', 12000).problem).toBe('over_balance');
    expect(checkOfflineAmount('ten', 12000)).toEqual({ cents: null, problem: 'invalid' });
  });
});
