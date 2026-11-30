/**
 * Daily housekeeping (worker task): deletes sign-in records nobody can use
 * any more. Never touches business data, the audit log or the outbox.
 */
import { and, isNotNull, lt, or } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { actionTokens, otpCodes, pushDevices, sessions } from '../db/schema';

const DAY = 24 * 60 * 60 * 1000;

export interface CleanupResult {
  sessions: number;
  otpCodes: number;
  actionTokens: number;
  pushDevices: number;
}

export async function cleanupExpired(db: DbOrTx, now: Date = new Date()): Promise<CleanupResult> {
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const s = await db
    .delete(sessions)
    .where(or(lt(sessions.expiresAt, ago(7)), and(isNotNull(sessions.revokedAt), lt(sessions.revokedAt, ago(30)))))
    .returning({ id: sessions.id });
  const o = await db.delete(otpCodes).where(lt(otpCodes.expiresAt, ago(1))).returning({ id: otpCodes.id });
  const a = await db.delete(actionTokens).where(lt(actionTokens.expiresAt, ago(30))).returning({ id: actionTokens.id });
  // Phones that haven't opened the app in 9 months are likely gone; they re-register on next open.
  const p = await db.delete(pushDevices).where(lt(pushDevices.lastSeenAt, ago(270))).returning({ id: pushDevices.id });
  return { sessions: s.length, otpCodes: o.length, actionTokens: a.length, pushDevices: p.length };
}
