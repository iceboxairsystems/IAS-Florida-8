/**
 * Outbox processor: sends queued messages (worker task, every 15 seconds).
 *
 * - Claims due rows (`queued`, sendAfter <= now) in batches with
 *   FOR UPDATE SKIP LOCKED and marks them `sending` in the same statement, so
 *   two workers never take the same row.
 * - Sends each one, then marks it `sent` (with the provider's id) or, on
 *   failure, puts it back in the queue with exponential backoff
 *   (1, 2, 4, 8 minutes). After MAX_ATTEMPTS failures, or a permanent error,
 *   it is `failed`.
 * - Never sends twice: a row left in `sending` (worker crashed mid-send) is
 *   marked failed after STALE_SENDING_MS instead of being retried, because we
 *   can't know whether the provider delivered it.
 * - Quiet hours are re-checked at send time for non-urgent texts (e.g. a
 *   backlog after downtime): they wait until 8 AM.
 * - Messages with codes or private links are scrubbed once they're done.
 */
import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import type { NotificationKey } from '@ias/shared';
import type { DbOrTx } from '../db/client';
import { notifications, pushDevices } from '../db/schema';
import { getSettings } from '../lib/settings';
import { SENSITIVE_KEYS, URGENT_SMS_KEYS, isQuietTime, smsSendTime } from '../modules/notifications/policy';
import { ProviderError, type Logger, type Providers } from '../modules/notifications/providers';
import { REDACTED_BODY, SKIP_REASONS } from '../modules/notifications/service';

export const MAX_ATTEMPTS = 5;
export const STALE_SENDING_MS = 10 * 60 * 1000;
const BASE_BACKOFF_MS = 60 * 1000;
const MAX_BACKOFF_MS = 30 * 60 * 1000;

export interface OutboxDeps {
  db: DbOrTx;
  providers: Providers;
  log: Logger;
}

export interface OutboxOptions {
  now?: () => Date;
  batchSize?: number;
  /** Upper bound per run so one run can't hog the worker. */
  maxPerRun?: number;
  /** Parallel sends within a batch. */
  concurrency?: number;
}

export interface OutboxResult {
  sent: number;
  retried: number;
  failed: number;
  skipped: number;
  deferred: number;
  recovered: number;
}

type Row = typeof notifications.$inferSelect;

export function backoffMs(attempt: number): number {
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, attempt - 1));
}

/** Claims up to `limit` due rows and marks them `sending`. */
export async function claimBatch(db: DbOrTx, limit: number, now: Date): Promise<Row[]> {
  const due = db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.status, 'queued'), lte(notifications.sendAfter, now)))
    .orderBy(notifications.sendAfter)
    .limit(limit)
    .for('update', { skipLocked: true });
  return db
    .update(notifications)
    .set({ status: 'sending', updatedAt: now })
    .where(and(inArray(notifications.id, due), eq(notifications.status, 'queued')))
    .returning();
}

/** Rows stuck in `sending` (crash mid-send) become failed: we never risk a duplicate. */
async function recoverStale(db: DbOrTx, now: Date): Promise<number> {
  const rows = await db
    .update(notifications)
    .set({
      status: 'failed',
      lastError: 'Interrupted while sending; not retried to avoid a duplicate message',
      updatedAt: now,
    })
    .where(and(eq(notifications.status, 'sending'), lte(notifications.updatedAt, new Date(now.getTime() - STALE_SENDING_MS))))
    .returning({ id: notifications.id, key: notifications.key });
  await scrub(db, rows);
  return rows.length;
}

async function scrub(db: DbOrTx, rows: { id: string; key: NotificationKey }[]): Promise<void> {
  const ids = rows.filter((r) => SENSITIVE_KEYS.has(r.key)).map((r) => r.id);
  if (ids.length) await db.update(notifications).set({ body: REDACTED_BODY, htmlBody: null }).where(inArray(notifications.id, ids));
}

type Outcome = 'sent' | 'retried' | 'failed' | 'skipped' | 'deferred';

async function deliver(deps: OutboxDeps, row: Row, now: Date, timeZone: string): Promise<Outcome> {
  const { db, providers, log } = deps;
  const finish = async (values: Partial<typeof notifications.$inferInsert>) => {
    const done = values.status === 'sent' || values.status === 'failed' || values.status === 'skipped';
    const scrubbed = done && SENSITIVE_KEYS.has(row.key) ? { body: REDACTED_BODY, htmlBody: null } : {};
    await db
      .update(notifications)
      .set({ ...values, ...scrubbed, updatedAt: new Date() })
      .where(and(eq(notifications.id, row.id), eq(notifications.status, 'sending')));
  };

  if (row.channel === 'sms' && !URGENT_SMS_KEYS.has(row.key) && isQuietTime(now, timeZone)) {
    await finish({ status: 'queued', sendAfter: smsSendTime(row.key, now, timeZone) });
    return 'deferred';
  }

  let deviceId: string | null = null;
  try {
    let result: { providerMessageId: string };
    if (row.channel === 'sms') {
      result = await providers.sms.send({ to: row.destination, body: row.body });
    } else if (row.channel === 'email') {
      result = await providers.email.send({ to: row.destination, subject: row.subject ?? '', text: row.body, html: row.htmlBody });
    } else {
      const [device] = await db.select().from(pushDevices).where(eq(pushDevices.token, row.destination));
      if (!device) {
        await finish({ status: 'skipped', skipReason: SKIP_REASONS.deviceUnregistered });
        return 'skipped';
      }
      deviceId = device.id;
      result = await providers.push.send({
        token: device.token,
        platform: device.platform === 'android' ? 'android' : 'ios',
        app: device.subjectType === 'staff' ? 'team' : 'client',
        title: row.subject ?? '',
        body: row.body,
        data: {
          key: row.key,
          notificationId: row.id,
          ...(row.relatedEntityType && row.relatedEntityId ? { relatedType: row.relatedEntityType, relatedId: row.relatedEntityId } : {}),
        },
      });
    }
    await finish({ status: 'sent', sentAt: new Date(), providerMessageId: result.providerMessageId.slice(0, 200), lastError: null });
    return 'sent';
  } catch (err) {
    const error = err instanceof ProviderError ? err : new ProviderError((err as Error)?.message ?? String(err));
    if (error.invalidToken && deviceId) await db.delete(pushDevices).where(eq(pushDevices.id, deviceId));
    if (error.notConfigured) {
      await finish({ status: 'skipped', skipReason: SKIP_REASONS.pushNotConfigured, lastError: error.message.slice(0, 500) });
      return 'skipped';
    }
    const attempts = row.attempts + 1;
    const lastError = error.message.slice(0, 500);
    if (error.permanent || error.invalidToken || attempts >= MAX_ATTEMPTS) {
      log.warn({ notificationId: row.id, channel: row.channel, key: row.key, attempts, err: lastError }, 'message failed');
      await finish({ status: 'failed', attempts, lastError });
      return 'failed';
    }
    await finish({ status: 'queued', attempts, lastError, sendAfter: new Date(now.getTime() + backoffMs(attempts)) });
    return 'retried';
  }
}

/** One run of the outbox: sends everything due now (bounded by maxPerRun). */
export async function processOutbox(deps: OutboxDeps, options: OutboxOptions = {}): Promise<OutboxResult> {
  const now = options.now ?? (() => new Date());
  const batchSize = options.batchSize ?? 25;
  const maxPerRun = options.maxPerRun ?? 500;
  const concurrency = Math.max(1, options.concurrency ?? 5);
  const result: OutboxResult = { sent: 0, retried: 0, failed: 0, skipped: 0, deferred: 0, recovered: 0 };

  result.recovered = await recoverStale(deps.db, now());
  const { timezone } = await getSettings(deps.db);
  let handled = 0;
  while (handled < maxPerRun) {
    const batch = await claimBatch(deps.db, Math.min(batchSize, maxPerRun - handled), now());
    if (batch.length === 0) break;
    handled += batch.length;
    for (let i = 0; i < batch.length; i += concurrency) {
      const outcomes = await Promise.all(
        batch.slice(i, i + concurrency).map((row) =>
          deliver(deps, row, now(), timezone).catch(async (err: unknown) => {
            // A database error while recording the outcome: leave the row in `sending`;
            // recoverStale marks it failed later rather than risking a second send.
            deps.log.error({ err, notificationId: row.id }, 'could not record message outcome');
            return 'failed' as const;
          }),
        ),
      );
      for (const outcome of outcomes) result[outcome] += 1;
    }
  }
  return result;
}

/** Counts for the owner's status screen. */
export async function outboxStats(db: DbOrTx, now: Date = new Date()) {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [row] = await db
    .select({
      queued: sql<number>`count(*) filter (where ${notifications.status} = 'queued')::int`,
      sending: sql<number>`count(*) filter (where ${notifications.status} = 'sending')::int`,
      failedLast24h: sql<number>`count(*) filter (where ${notifications.status} = 'failed' and ${notifications.updatedAt} >= ${since})::int`,
      sentLast24h: sql<number>`count(*) filter (where ${notifications.status} = 'sent' and ${notifications.sentAt} >= ${since})::int`,
    })
    .from(notifications);
  return row ?? { queued: 0, sending: 0, failedLast24h: 0, sentLast24h: 0 };
}
