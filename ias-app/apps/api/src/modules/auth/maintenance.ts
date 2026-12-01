/**
 * Housekeeping for sign-in data. Call `purgeExpiredAuthRecords` once a day
 * from the worker: expired or used credentials have no value and are only a
 * liability if the database leaks. The audit log keeps the history.
 */
import { and, isNotNull, lt, or } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client';
import { actionTokens, otpCodes, sessions } from '../../db/schema';

const DAY = 24 * 60 * 60 * 1000;

export interface PurgeResult {
  sessions: number;
  otpCodes: number;
  actionTokens: number;
}

export async function purgeExpiredAuthRecords(db: DbOrTx, now = new Date()): Promise<PurgeResult> {
  /** Ended sessions stay 30 days (useful when investigating an incident), then go. */
  const sessionCutoff = new Date(now.getTime() - 30 * DAY);
  const deletedSessions = await db
    .delete(sessions)
    .where(
      or(
        lt(sessions.expiresAt, sessionCutoff),
        and(isNotNull(sessions.revokedAt), lt(sessions.revokedAt, sessionCutoff)),
        // Idle-expired sessions are never usable again (longest idle timeout is 60 days).
        lt(sessions.lastSeenAt, new Date(now.getTime() - 90 * DAY)),
      ),
    )
    .returning({ id: sessions.id });
  // Codes live 10 minutes; one day keeps the hourly per-destination cap meaningful.
  const deletedCodes = await db
    .delete(otpCodes)
    .where(lt(otpCodes.createdAt, new Date(now.getTime() - DAY)))
    .returning({ id: otpCodes.id });
  const deletedTokens = await db
    .delete(actionTokens)
    .where(
      or(
        lt(actionTokens.expiresAt, sessionCutoff),
        and(isNotNull(actionTokens.consumedAt), lt(actionTokens.consumedAt, sessionCutoff)),
      ),
    )
    .returning({ id: actionTokens.id });
  return {
    sessions: deletedSessions.length,
    otpCodes: deletedCodes.length,
    actionTokens: deletedTokens.length,
  };
}
