/**
 * Building blocks shared by the staff and customer sign-in services and by
 * the team module: lockout bookkeeping, single-use links, recovery codes and
 * audit entries with an explicit actor.
 */
import { randomInt } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import {
  STAFF_ACCEPT_INVITE_PATH,
  STAFF_INVITE_TTL_HOURS,
  STAFF_RESET_PASSWORD_PATH,
  STAFF_RESET_TTL_MINUTES,
} from '@ias/shared';
import type { AppConfig } from '../../config';
import type { DbOrTx } from '../../db/client';
import { actionTokens, auditLog, staffUsers } from '../../db/schema';
import { hmacHex, randomToken, sha256Hex } from '../../lib/crypto';
import { AppError, badRequest } from '../../lib/errors';
import { LOCKOUT_MS, LOCKOUT_THRESHOLD } from './limits';

// ---------------------------------------------------------------------------
// Errors (generic on purpose: they never say which part was wrong)
// ---------------------------------------------------------------------------

export const invalidCredentials = () =>
  new AppError(401, 'unauthorized', 'Email or password is incorrect');

/** Whole minutes left on a lock (at least 1); the full 15 when the end is unknown. */
export function lockMinutesLeft(lockedUntil: Date | null | undefined, now = new Date()): number {
  if (!lockedUntil) return LOCKOUT_MS / 60_000;
  return Math.max(1, Math.ceil((lockedUntil.getTime() - now.getTime()) / 60_000));
}

/** 429 with the time left, sent by the attempt that locks the account and by every attempt while it is locked. */
export const accountLocked = (lockedUntil?: Date | null) =>
  new AppError(
    429,
    'rate_limited',
    `Too many failed attempts. Try again in ${lockMinutesLeft(lockedUntil)} minutes or reset your password.`,
  );
export const invalidMfaCode = () =>
  badRequest('That code is not valid. Check the time on your phone and try the newest code.', {
    code: ['That code is not valid'],
  });

// ---------------------------------------------------------------------------
// Audit with an explicit actor (sign-in requests have no session yet)
// ---------------------------------------------------------------------------

export interface AuthAuditEntry {
  action: string;
  /** Who did it; defaults to whoever is signed in on the request, else "system" (anonymous request). */
  actor?: { type: 'staff' | 'customer'; id: string } | null;
  entityType?: 'staff_user' | 'portal_user' | null;
  entityId?: string | null;
  /** Never codes, tokens, passwords or secrets. */
  metadata?: Record<string, unknown>;
}

export async function auditAuth(
  db: DbOrTx,
  request: FastifyRequest | null,
  entry: AuthAuditEntry,
): Promise<void> {
  const auth = request?.auth ?? null;
  const actor =
    entry.actor ??
    (auth?.kind === 'staff'
      ? { type: 'staff' as const, id: auth.staff.id }
      : auth?.kind === 'portal'
        ? { type: 'customer' as const, id: auth.portalUser.id }
        : null);
  await db.insert(auditLog).values({
    actorType: actor?.type ?? 'system',
    actorId: actor?.id ?? null,
    action: entry.action,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    ip: request?.ip ?? null,
    requestId: request?.id ?? null,
    metadata: entry.metadata ?? {},
  });
}

// ---------------------------------------------------------------------------
// Staff lockout: 5 failed attempts (password or two-step code) -> 15 minutes
// ---------------------------------------------------------------------------

export interface AttemptReservation {
  /** False while the account is locked: don't check the credential at all. */
  allowed: boolean;
  /** This attempt is the one that locks the account if it fails. */
  locksOnFailure: boolean;
  /** When the lock (current, or the one this attempt would cause) ends; null when the account is not locked. */
  lockedUntil: Date | null;
}

/**
 * Counts an attempt *before* checking the credential, atomically, so parallel
 * guesses can't slip past the limit. A successful check calls
 * `clearFailedAttempts`; a failed one leaves the count as is.
 */
export async function reserveStaffAttempt(
  db: DbOrTx,
  staffUserId: string,
): Promise<AttemptReservation> {
  const nextCount = sql`(CASE WHEN ${staffUsers.lockedUntil} IS NOT NULL AND ${staffUsers.lockedUntil} <= now() THEN 1 ELSE ${staffUsers.failedLoginCount} + 1 END)`;
  const rows = await db
    .update(staffUsers)
    .set({
      failedLoginCount: nextCount,
      lockedUntil: sql`(CASE WHEN ${nextCount} >= ${LOCKOUT_THRESHOLD} THEN now() + make_interval(secs => ${LOCKOUT_MS / 1000}) ELSE NULL END)`,
    })
    .where(
      and(
        eq(staffUsers.id, staffUserId),
        sql`(${staffUsers.lockedUntil} IS NULL OR ${staffUsers.lockedUntil} <= now())`,
      ),
    )
    .returning({ lockedUntil: staffUsers.lockedUntil });
  if (!rows.length) {
    const [locked] = await db
      .select({ lockedUntil: staffUsers.lockedUntil })
      .from(staffUsers)
      .where(eq(staffUsers.id, staffUserId));
    return { allowed: false, locksOnFailure: false, lockedUntil: locked?.lockedUntil ?? null };
  }
  const lockedUntil = rows[0]!.lockedUntil;
  return { allowed: true, locksOnFailure: lockedUntil !== null, lockedUntil };
}

export async function clearFailedAttempts(db: DbOrTx, staffUserId: string): Promise<void> {
  await db
    .update(staffUsers)
    .set({ failedLoginCount: 0, lockedUntil: null })
    .where(eq(staffUsers.id, staffUserId));
}

// ---------------------------------------------------------------------------
// Single-use links (staff invites and password resets)
// ---------------------------------------------------------------------------

export type ActionPurpose = 'staff_invite' | 'staff_password_reset';

const ACTION_TTL_MS: Record<ActionPurpose, number> = {
  staff_invite: STAFF_INVITE_TTL_HOURS * 60 * 60 * 1000,
  staff_password_reset: STAFF_RESET_TTL_MINUTES * 60 * 1000,
};

/**
 * Creates a new link token (only its sha256 is stored) and invalidates any
 * earlier unused token of the same purpose for that person.
 */
export async function createActionToken(
  db: DbOrTx,
  staffUserId: string,
  purpose: ActionPurpose,
): Promise<{ token: string; expiresAt: Date }> {
  const now = new Date();
  await db
    .update(actionTokens)
    .set({ consumedAt: now })
    .where(
      and(
        eq(actionTokens.staffUserId, staffUserId),
        eq(actionTokens.purpose, purpose),
        isNull(actionTokens.consumedAt),
      ),
    );
  const token = randomToken(32);
  const expiresAt = new Date(now.getTime() + ACTION_TTL_MS[purpose]);
  await db
    .insert(actionTokens)
    .values({ tokenHash: sha256Hex(token), purpose, staffUserId, expiresAt });
  return { token, expiresAt };
}

/** Team-app link for a token. The token is in the fragment so it never reaches server logs or Referer headers. */
export function actionLink(config: AppConfig, purpose: ActionPurpose, token: string): string {
  const base = config.PUBLIC_TEAM_APP_URL.replace(/\/+$/, '');
  const path = purpose === 'staff_invite' ? STAFF_ACCEPT_INVITE_PATH : STAFF_RESET_PASSWORD_PATH;
  return `${base}${path}#token=${token}`;
}

/** Finds a usable token without consuming it (so a rejected password doesn't burn the link). */
export async function findActionToken(db: DbOrTx, token: string, purpose: ActionPurpose) {
  const [row] = await db
    .select({ token: actionTokens, staff: staffUsers })
    .from(actionTokens)
    .innerJoin(staffUsers, eq(staffUsers.id, actionTokens.staffUserId))
    .where(
      and(
        eq(actionTokens.tokenHash, sha256Hex(token)),
        eq(actionTokens.purpose, purpose),
        isNull(actionTokens.consumedAt),
        gt(actionTokens.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Marks the token used (atomically: only one request can win) and voids the person's other open links. */
export async function consumeActionToken(
  db: DbOrTx,
  tokenId: string,
  staffUserId: string,
): Promise<boolean> {
  const now = new Date();
  const won = await db
    .update(actionTokens)
    .set({ consumedAt: now })
    .where(
      and(
        eq(actionTokens.id, tokenId),
        isNull(actionTokens.consumedAt),
        gt(actionTokens.expiresAt, now),
      ),
    )
    .returning({ id: actionTokens.id });
  if (!won.length) return false;
  await db
    .update(actionTokens)
    .set({ consumedAt: now })
    .where(and(eq(actionTokens.staffUserId, staffUserId), isNull(actionTokens.consumedAt)));
  return true;
}

/** Voids every open invite/reset link of a person (deactivation, role change...). */
export async function voidActionTokens(db: DbOrTx, staffUserId: string): Promise<void> {
  await db
    .update(actionTokens)
    .set({ consumedAt: new Date() })
    .where(and(eq(actionTokens.staffUserId, staffUserId), isNull(actionTokens.consumedAt)));
}

// ---------------------------------------------------------------------------
// Recovery codes
// ---------------------------------------------------------------------------

/** No 0/o, 1/l/i: easy to read back from paper. */
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** "k7m2p-x9qrt": 10 characters, ~49 bits each. */
export function generateRecoveryCode(): string {
  let raw = '';
  for (let i = 0; i < 10; i++) raw += RECOVERY_ALPHABET[randomInt(0, RECOVERY_ALPHABET.length)];
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}

/** Keyed hash bound to the person, so a leaked table can't be brute-forced offline or reused across accounts. */
export function recoveryCodeHash(hmacKey: string, staffUserId: string, code: string): string {
  const normalized = code.toLowerCase().replace(/[\s-]/g, '');
  return hmacHex(hmacKey, `recovery:${staffUserId}:${normalized}`);
}
