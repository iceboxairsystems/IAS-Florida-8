import { describe, expect, it } from 'vitest';
import { dataCodewords, encodeQr, qrPath, rawDataModules, rsDivisor, rsRemainder } from './qr';

describe('QR encoder', () => {
  it('knows the capacity tables', () => {
    expect(rawDataModules(1)).toBe(208);
    expect(dataCodewords(1, 'M')).toBe(16);
    expect(dataCodewords(1, 'L')).toBe(19);
    expect(dataCodewords(7, 'M')).toBe(124);
    expect(dataCodewords(7, 'Q')).toBe(88);
    expect(dataCodewords(10, 'M')).toBe(216);
    expect(dataCodewords(40, 'L')).toBe(2956);
  });

  it('computes Reed–Solomon error correction (ISO 18004 "HELLO WORLD" 1-M example)', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(rsRemainder(data, rsDivisor(10))).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  it('picks the smallest version that fits and draws the fixed patterns', () => {
    const uri =
      'otpauth://totp/IAS%20Florida:dispatch%40demo.iasflorida.com?secret=LM4IK4LSQEOQZOJ2D7WV3OYIU3SPTGNV&issuer=IAS%20Florida&algorithm=SHA1&digits=6&period=30';
    const code = encodeQr(uri, 'M');
    expect(code.version).toBe(9); // 154 bytes: 8-M holds 150, 9-M holds 178
    expect(code.size).toBe(53);
    const m = code.modules;
    // Finder patterns: dark 7×7 ring with a light ring and dark 3×3 center, in three corners.
    for (const [x, y] of [
      [0, 0],
      [code.size - 7, 0],
      [0, code.size - 7],
    ] as const) {
      expect(m[y]![x]).toBe(true);
      expect(m[y + 1]![x + 1]).toBe(false);
      expect(m[y + 3]![x + 3]).toBe(true);
      expect(m[y + 6]![x + 6]).toBe(true);
    }
    // Timing pattern alternates on row 6 between the finders.
    for (let x = 8; x < code.size - 8; x++) expect(m[6]![x]).toBe(x % 2 === 0);
    // The always-dark module.
    expect(m[code.size - 8]![8]).toBe(true);
    expect(code.mask).toBeGreaterThanOrEqual(0);
    expect(code.mask).toBeLessThan(8);
  });

  it('is deterministic and renders an SVG path', () => {
    const a = encodeQr('hello', 'M');
    const b = encodeQr('hello', 'M');
    expect(a.modules).toEqual(b.modules);
    expect(a.version).toBe(1);
    expect(qrPath(a)).toMatch(/^M4 4h1v1h-1z/);
  });

  it('rejects text that does not fit', () => {
    expect(() => encodeQr('x'.repeat(3000), 'H')).toThrow(RangeError);
  });
});
