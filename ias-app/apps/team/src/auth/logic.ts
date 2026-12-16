/**
 * Pure auth helpers (no React), unit-tested in logic.test.ts.
 */
import { can, type AuthNextStep, type Permission, type StaffRole, type StaffWho, type Who } from '@ias/shared';

/** Where the app is in the sign-in flow. */
export type AuthPhase = 'loading' | 'error' | 'signed_out' | 'mfa_setup' | 'mfa_verify' | 'signed_in';

export interface AuthSnapshot {
  phase: AuthPhase;
  who: StaffWho | null;
}

export const SIGNED_OUT: AuthSnapshot = { phase: 'signed_out', who: null };

/** Turns a /auth/me or sign-in response into the app's state. Customer (portal) sessions don't belong here. */
export function snapshotFrom(response: { who: Who; next: AuthNextStep }): AuthSnapshot {
  const { who, next } = response;
  if (who.kind !== 'staff') return SIGNED_OUT;
  switch (next) {
    case 'done':
      return { phase: 'signed_in', who };
    case 'mfa_setup':
      return { phase: 'mfa_setup', who };
    case 'mfa_verify':
      return { phase: 'mfa_verify', who };
    default:
      return SIGNED_OUT;
  }
}

/** First screen after signing in. */
export function homePathFor(role: StaffRole): string {
  return can(role, 'dashboard.office') ? '/today' : '/field';
}

const AUTH_PATHS = ['/sign-in', '/two-step', '/forgot-password', '/reset-password', '/accept-invite'];

/**
 * Where to go after signing in. Only same-app paths are allowed (no "//evil.com",
 * no "https://…", no auth pages); anything else falls back to the role's home.
 */
export function safeRedirect(from: string | null | undefined, role: StaffRole): string {
  const home = homePathFor(role);
  if (!from || !from.startsWith('/') || from.startsWith('//') || from.startsWith('/\\')) return home;
  if ([...from].some((ch) => ch.charCodeAt(0) < 32)) return home;
  const path = from.split(/[?#]/)[0] ?? '';
  if (AUTH_PATHS.some((p) => path === p || path.startsWith(`${p}/`))) return home;
  if (path === '/' || path === '') return home;
  return from;
}

/** Permission check that tolerates a missing session (renders nothing instead of crashing). */
export function hasPermission(who: StaffWho | null | undefined, permission: Permission): boolean {
  return Boolean(who && can(who.role, permission));
}

/** Recovery codes as a downloadable text file. */
export function recoveryCodesFile(codes: readonly string[], account: string, issuedAt: Date): string {
  return [
    'IAS Team — two-step verification recovery codes',
    `Account: ${account}`,
    `Created: ${issuedAt.toISOString()}`,
    '',
    'Each code works once. Keep them somewhere safe and private.',
    '',
    ...codes.map((code, i) => `${String(i + 1).padStart(2, ' ')}. ${code}`),
    '',
  ].join('\n');
}

/** "k7m2px9qrt" → "k7m2p-x9qrt" for reading. */
export function formatRecoveryCode(code: string): string {
  const clean = code.replace(/[\s-]/g, '');
  return clean.length === 10 ? `${clean.slice(0, 5)}-${clean.slice(5)}` : code;
}

/** Groups a base32 secret in blocks of 4 for manual entry. */
export function formatSecret(secret: string): string {
  return secret.replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
}

/** Reads the label from an otpauth URI for display ("IAS Florida: owner@…"). */
export function otpauthLabel(uri: string): string | null {
  try {
    const url = new URL(uri);
    if (url.protocol !== 'otpauth:') return null;
    return decodeURIComponent(url.pathname.replace(/^\/+/, '').replace(/^totp\//, ''));
  } catch {
    return null;
  }
}

const SIGN_IN_NOTICE_KEY = 'ias.signInNotice';

/**
 * Carries a one-off message to the sign-in screen across a sign-out (the two-step screen uses it when
 * the account gets locked: the API also ends that half-signed-in session, so the person lands on
 * sign-in and must read why). sessionStorage, so it never outlives the tab.
 */
export function rememberSignInNotice(message: string): void {
  try {
    window.sessionStorage.setItem(SIGN_IN_NOTICE_KEY, message);
  } catch {
    /* private mode or storage blocked: the message is simply not carried over */
  }
}

/** Reads and clears the message left by rememberSignInNotice. */
export function takeSignInNotice(): string | null {
  try {
    const value = window.sessionStorage.getItem(SIGN_IN_NOTICE_KEY);
    if (value) window.sessionStorage.removeItem(SIGN_IN_NOTICE_KEY);
    return value || null;
  } catch {
    return null;
  }
}
