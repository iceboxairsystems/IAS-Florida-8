/**
 * QR sticker codes for equipment: random tokens and the client-app link a
 * sticker opens. The API sets the base URL from its config at startup
 * (customers module); code running elsewhere falls back to the environment,
 * then the development default.
 */
import { randomInt } from 'node:crypto';
import { QR_TOKEN_ALPHABET, QR_TOKEN_LENGTH, qrPagePath } from '@ias/shared';

/** 12 symbols from a 31-symbol alphabet: about 59 bits, uniformly random (crypto.randomInt). */
export function generateQrToken(): string {
  let out = '';
  for (let i = 0; i < QR_TOKEN_LENGTH; i++) out += QR_TOKEN_ALPHABET[randomInt(0, QR_TOKEN_ALPHABET.length)];
  return out;
}

let configuredBaseUrl: string | null = null;

export function setQrBaseUrl(url: string): void {
  configuredBaseUrl = url.replace(/\/+$/, '');
}

/** PUBLIC_CLIENT_APP_URL + "/q/" + token. */
export function equipmentQrUrl(token: string): string {
  const base = (configuredBaseUrl ?? process.env.PUBLIC_CLIENT_APP_URL ?? 'http://localhost:5173').replace(/\/+$/, '');
  return `${base}${qrPagePath(token)}`;
}

/** The link for a row's token, or null when the unit has no sticker yet. */
export const qrUrlOrNull = (token: string | null): string | null => (token ? equipmentQrUrl(token) : null);
