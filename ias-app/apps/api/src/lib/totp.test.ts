import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  hotp,
  totp,
  totpStep,
  totpUri,
  verifyTotp,
} from './totp';

const SEED_SHA1 = Buffer.from('12345678901234567890');
const SEED_SHA256 = Buffer.from('12345678901234567890123456789012');
const SEED_SHA512 = Buffer.from('1234567890123456789012345678901234567890123456789012345678901234');

describe('base32 (RFC 4648 test vectors)', () => {
  const vectors: Array<[string, string]> = [
    ['', ''],
    ['f', 'MY'],
    ['fo', 'MZXQ'],
    ['foo', 'MZXW6'],
    ['foob', 'MZXW6YQ'],
    ['fooba', 'MZXW6YTB'],
    ['foobar', 'MZXW6YTBOI'],
  ];
  it.each(vectors)('encodes %j as %s and back', (plain, encoded) => {
    expect(base32Encode(Buffer.from(plain))).toBe(encoded);
    expect(base32Decode(encoded).toString()).toBe(plain);
  });

  it('decodes lower case, spaces and padding', () => {
    expect(base32Decode('mzxw 6ytb oi======').toString()).toBe('foobar');
  });

  it('rejects characters outside the alphabet', () => {
    expect(() => base32Decode('MZXW1')).toThrow();
  });

  it('round-trips random secrets of 160 bits', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(secret)).toHaveLength(20);
    expect(generateTotpSecret()).not.toBe(secret);
  });
});

describe('HOTP (RFC 4226 appendix D)', () => {
  const expected = [
    '755224',
    '287082',
    '359152',
    '969429',
    '338314',
    '254676',
    '287922',
    '162583',
    '399871',
    '520489',
  ];
  it.each(expected.map((code, counter) => [counter, code] as const))(
    'counter %i -> %s',
    (counter, code) => {
      expect(hotp(SEED_SHA1, counter)).toBe(code);
    },
  );

  it('refuses negative or fractional counters', () => {
    expect(() => hotp(SEED_SHA1, -1)).toThrow();
    expect(() => hotp(SEED_SHA1, 1.5)).toThrow();
  });
});

describe('TOTP (RFC 6238 appendix B, 8 digits)', () => {
  const vectors: Array<[number, string, string, string]> = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ];
  it.each(vectors)('time %i', (seconds, sha1, sha256, sha512) => {
    const ms = seconds * 1000;
    expect(totp(base32Encode(SEED_SHA1), ms, { digits: 8 })).toBe(sha1);
    expect(totp(base32Encode(SEED_SHA256), ms, { digits: 8, algorithm: 'sha256' })).toBe(sha256);
    expect(totp(base32Encode(SEED_SHA512), ms, { digits: 8, algorithm: 'sha512' })).toBe(sha512);
  });

  it('uses 30-second steps', () => {
    expect(totpStep(59_000)).toBe(1);
    expect(totpStep(60_000)).toBe(2);
    expect(totpStep(1111111109_000)).toBe(0x23523ec);
  });
});

describe('verifyTotp', () => {
  const secret = base32Encode(SEED_SHA1);
  const now = 1_700_000_000_000;
  const step = totpStep(now);
  const codeAt = (offsetSteps: number) => totp(secret, now + offsetSteps * 30_000);

  it('accepts the current code and returns its step', () => {
    expect(verifyTotp(secret, codeAt(0), { timeMs: now })).toBe(step);
  });

  it('accepts one step of clock drift either way, not two', () => {
    expect(verifyTotp(secret, codeAt(-1), { timeMs: now })).toBe(step - 1);
    expect(verifyTotp(secret, codeAt(1), { timeMs: now })).toBe(step + 1);
    expect(verifyTotp(secret, codeAt(-2), { timeMs: now })).toBeNull();
    expect(verifyTotp(secret, codeAt(2), { timeMs: now })).toBeNull();
  });

  it('rejects a code whose step was already used (replay)', () => {
    expect(verifyTotp(secret, codeAt(0), { timeMs: now, afterStep: step })).toBeNull();
    expect(verifyTotp(secret, codeAt(-1), { timeMs: now, afterStep: step - 1 })).toBeNull();
    expect(verifyTotp(secret, codeAt(1), { timeMs: now, afterStep: step })).toBe(step + 1);
  });

  it('rejects malformed codes and wrong codes', () => {
    const good = codeAt(0);
    const wrong = String((Number(good) + 1) % 1_000_000).padStart(6, '0');
    expect(verifyTotp(secret, wrong, { timeMs: now })).toBeNull();
    expect(verifyTotp(secret, '12345', { timeMs: now })).toBeNull();
    expect(verifyTotp(secret, '12345a', { timeMs: now })).toBeNull();
    expect(verifyTotp(secret, `${good}0`, { timeMs: now })).toBeNull();
    expect(verifyTotp(secret, '', { timeMs: now })).toBeNull();
  });
});

describe('totpUri', () => {
  it('builds an otpauth URI that authenticator apps understand', () => {
    const uri = totpUri({
      secret: 'JBSWY3DPEHPK3PXP',
      accountName: 'ana@iasflorida.com',
      issuer: 'IAS Florida',
    });
    expect(uri).toBe(
      'otpauth://totp/IAS%20Florida:ana%40iasflorida.com?secret=JBSWY3DPEHPK3PXP&issuer=IAS%20Florida&algorithm=SHA1&digits=6&period=30',
    );
    const parsed = new URL(uri);
    expect(parsed.protocol).toBe('otpauth:');
    expect(parsed.searchParams.get('secret')).toBe('JBSWY3DPEHPK3PXP');
    expect(parsed.searchParams.get('issuer')).toBe('IAS Florida');
  });
});
