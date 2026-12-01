/**
 * Daily housekeeping (worker task). Never touches business data, the audit
 * log or the outbox.
 * - Sign-in records (sessions, one-time codes, invite/reset tokens): the
 *   security module's purgeExpiredAuthRecords is the single source of truth
 *   for what may be deleted and when.
 * - Push devices not seen for 9 months (the app re-registers on next open).
 */
import { lt } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { pushDevices } from '../db/schema';
import { purgeExpiredAuthRecords, type PurgeResult } from '../modules/auth/maintenance';

const DAY = 24 * 60 * 60 * 1000;
export const STALE_PUSH_DEVICE_DAYS = 270;

export interface CleanupResult extends PurgeResult {
  pushDevices: number;
}

export async function cleanupExpired(db: DbOrTx, now: Date = new Date()): Promise<CleanupResult> {
  const auth = await purgeExpiredAuthRecords(db, now);
  const stale = await db
    .delete(pushDevices)
    .where(lt(pushDevices.lastSeenAt, new Date(now.getTime() - STALE_PUSH_DEVICE_DAYS * DAY)))
    .returning({ id: pushDevices.id });
  return { ...auth, pushDevices: stale.length };
}
