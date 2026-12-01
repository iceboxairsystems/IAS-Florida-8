/**
 * Time-based one-time passwords (RFC 6238) on top of HOTP (RFC 4226), using
 * only node:crypto. Compatible with Google Authenticator, Microsoft
 * Authenticator, 1Password, Authy...: SHA-1, 6 digits, 30-second steps.
 *
 * Secrets are random 160-bit values encoded in base32 (RFC 4648, no padding),
 * which is what authenticator apps expect in the otpauth:// URI.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type TotpAlgorithm = 'sha1' | 'sha256' | 'sha512';

export interface TotpOptions {
  /** Default 30 seconds. */
  period?: number;
  /** Default 6. */
  digits?: number;
  /** Default sha1 (the only one every authenticator app supports). */
  algorithm?: TotpAlgorithm;
}

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(data: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of data) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Decodes base32, ignoring case, spaces, dashes and "=" padding. Throws on other characters. */
export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error('Invalid base32 character');
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** A new random secret (default 20 bytes = 160 bits, as RFC 4226 recommends), base32 encoded. */
export function generateTotpSecret(bytes = 20): string {
  return base32Encode(randomBytes(bytes));
}

/** HOTP value for a counter (RFC 4226 section 5.3, dynamic truncation). */
export function hotp(
  key: Buffer,
  counter: number,
  digits = TOTP_DIGITS,
  algorithm: TotpAlgorithm = 'sha1',
): string {
  if (!Number.isSafeInteger(counter) || counter < 0) throw new Error('Invalid HOTP counter');
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac(algorithm, key).update(message).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);
  return (binary % 10 ** digits).toString().padStart(digits, '0');
}

/** The RFC 6238 time step (T) for a moment in time. */
export function totpStep(timeMs: number, period = TOTP_PERIOD_SECONDS): number {
  return Math.floor(timeMs / 1000 / period);
}

/** The code an authenticator app shows at `timeMs` for a base32 secret. */
export function totp(secretBase32: string, timeMs: number, options: TotpOptions = {}): string {
  const key = base32Decode(secretBase32);
  return hotp(key, totpStep(timeMs, options.period), options.digits, options.algorithm);
}

export interface VerifyTotpOptions extends TotpOptions {
  /** Defaults to Date.now(). */
  timeMs?: number;
  /** Steps accepted before/after the current one to absorb clock drift. Default 1 (±30 s). */
  window?: number;
  /**
   * Replay protection: the last step that was successfully used. Only steps
   * strictly greater are accepted, so a code can't be used twice.
   */
  afterStep?: number | null;
}

/**
 * Checks a code against the current step ± window. Returns the matched step
 * (store it as the new `afterStep`) or null. Every candidate is compared in
 * constant time, so timing doesn't reveal which step was close.
 */
export function verifyTotp(
  secretBase32: string,
  code: string,
  options: VerifyTotpOptions = {},
): number | null {
  const digits = options.digits ?? TOTP_DIGITS;
  if (code.length !== digits || !/^\d+$/.test(code)) return null;
  const key = base32Decode(secretBase32);
  const current = totpStep(options.timeMs ?? Date.now(), options.period);
  const window = options.window ?? 1;
  const given = Buffer.from(code);
  let matched: number | null = null;
  for (let step = current - window; step <= current + window; step++) {
    if (step < 0) continue;
    const expected = Buffer.from(hotp(key, step, digits, options.algorithm));
    const equal = timingSafeEqual(expected, given);
    const fresh =
      options.afterStep === null || options.afterStep === undefined || step > options.afterStep;
    if (equal && fresh && matched === null) matched = step;
  }
  return matched;
}

/**
 * otpauth:// URI for authenticator apps (rendered as a QR code by the team app).
 * Format: https://github.com/google/google-authenticator/wiki/Key-Uri-Format
 */
export function totpUri(
  input: { secret: string; accountName: string; issuer: string } & TotpOptions,
): string {
  const label = `${encodeURIComponent(input.issuer)}:${encodeURIComponent(input.accountName)}`;
  const params = new URLSearchParams({
    secret: input.secret,
    issuer: input.issuer,
    algorithm: (input.algorithm ?? 'sha1').toUpperCase(),
    digits: String(input.digits ?? TOTP_DIGITS),
    period: String(input.period ?? TOTP_PERIOD_SECONDS),
  });
  // URLSearchParams encodes spaces as "+", which some authenticator apps show literally.
  return `otpauth://totp/${label}?${params.toString().replace(/\+/g, '%20')}`;
}
