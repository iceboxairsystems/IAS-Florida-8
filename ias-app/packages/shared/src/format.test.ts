import { describe, expect, it } from 'vitest';
import { formatUsPhone, normalizeUsPhone, parseMoneyToCents } from './format';

describe('parseMoneyToCents', () => {
  it('reads US and Spanish decimal styles with one rule (1–2 digits after the last separator = decimals)', () => {
    expect(parseMoneyToCents('105.93')).toBe(10593);
    expect(parseMoneyToCents('$1,050')).toBe(105000);
    expect(parseMoneyToCents('1050.5')).toBe(105050);
    expect(parseMoneyToCents('89,99')).toBe(8999);
    expect(parseMoneyToCents('1,50')).toBe(150);
    expect(parseMoneyToCents('1.250,00')).toBe(125000);
    expect(parseMoneyToCents('1,250.00')).toBe(125000);
    expect(parseMoneyToCents('12')).toBe(1200);
    expect(parseMoneyToCents('12.5')).toBe(1250);
    expect(parseMoneyToCents('12,5')).toBe(1250);
    expect(parseMoneyToCents('1,250')).toBe(125000);
    expect(parseMoneyToCents('1.250')).toBe(125000);
    expect(parseMoneyToCents('1,250,000.50')).toBe(125000050);
    // Exactly three digits after the last separator always group thousands (Spanish "12.345" = twelve thousand).
    expect(parseMoneyToCents('12.345')).toBe(1234500);
    expect(parseMoneyToCents(' $ 0.99 ')).toBe(99);
    expect(parseMoneyToCents('1 250')).toBe(125000); // spaces are ignored, as before
    expect(parseMoneyToCents('0')).toBe(0);
  });

  it('rejects text that is not an amount', () => {
    for (const bad of ['', 'abc', '-12.50', '1,25,00', '1.2.3', '12,', '.5', '1,2345', '$', '1,2,345']) {
      expect(parseMoneyToCents(bad), bad).toBeNull();
    }
  });
});

describe('phones', () => {
  it('normalizes and formats US numbers', () => {
    expect(normalizeUsPhone('(305) 555-0110')).toBe('+13055550110');
    expect(formatUsPhone('+13055550110')).toBe('(305) 555-0110');
  });
});
