/**
 * A small scheduler for the worker process.
 *
 * - Each task runs on a fixed interval (`every` ms) or once a day at a local
 *   time (`dailyAt` "HH:MM" in the business time zone), with catch-up: a daily
 *   task missed while the worker was down runs as soon as it starts.
 * - `scheduled_task_runs` stores the last start/finish/result per task, so
 *   schedules survive restarts and the owner can see them. Setting
 *   `requested_at` (e.g. "Back up now") makes the task run on the next tick;
 *   starting the task clears it.
 * - Only one worker runs a given task at a time: the task holds a Postgres
 *   session advisory lock (pg_try_advisory_lock) on its own connection while
 *   it runs, and re-checks that it is still due after taking the lock.
 * - A failing task is logged and recorded; the loop keeps going.
 */
import { eq } from 'drizzle-orm';
import type pg from 'pg';
import { parseClock, toLocal } from '@ias/shared';
import type { Database } from '../db/client';
import { scheduledTaskRuns } from '../db/schema';
import type { Logger } from '../modules/notifications/providers';

/** First key of the two-key advisory lock: "IAS" tasks. */
export const LOCK_NAMESPACE = 0x1a5;

export type TaskSchedule = { every: number } | { dailyAt: string };

export interface TaskContext {
  now: Date;
  signal: AbortSignal;
  /** True when someone asked for this run (requested_at) rather than the schedule. */
  requested: boolean;
}

export interface TaskDefinition {
  name: string;
  schedule: TaskSchedule;
  /** Returns a short summary stored as `last_result` ("sent 3"). */
  run(ctx: TaskContext): Promise<string | number | void>;
}

export interface TaskState {
  lastStartedAt: Date | null;
  requestedAt: Date | null;
}

export type RunOutcome = 'ran' | 'failed' | 'locked' | 'not_due' | 'busy';

export interface SchedulerOptions {
  db: Database;
  pool: pg.Pool;
  log: Logger;
  tasks: TaskDefinition[];
  /** Business time zone for daily tasks (read each tick so a settings change applies). */
  timeZone: () => Promise<string>;
  tickMs?: number;
  now?: () => Date;
  /**
   * Tasks started at once by the scheduler (default: no limit). Each running task holds a pool
   * connection for its advisory lock and needs another for its queries, so the worker sets this to
   * half its pool size: the due tasks beyond it start on the following ticks.
   */
  maxConcurrent?: number;
}

export function isDue(schedule: TaskSchedule, state: TaskState | undefined, now: Date, timeZone: string): boolean {
  const last = state?.lastStartedAt ?? null;
  if (state?.requestedAt) return true;
  if ('every' in schedule) return !last || now.getTime() - last.getTime() >= schedule.every;
  const at = parseClock(schedule.dailyAt);
  const today = toLocal(now, timeZone);
  if (today.minutes < at) return false;
  if (!last) return true;
  const prev = toLocal(last, timeZone);
  return prev.date < today.date || (prev.date === today.date && prev.minutes < at);
}

async function readStates(db: Database): Promise<Map<string, TaskState>> {
  const rows = await db.select().from(scheduledTaskRuns);
  return new Map(rows.map((r) => [r.name, { lastStartedAt: r.lastStartedAt, requestedAt: r.requestedAt }]));
}

/** Asks the worker to run a task on its next tick (used by "Back up now"). */
export async function requestTaskRun(db: Database, name: string, at: Date = new Date()): Promise<void> {
  await db
    .insert(scheduledTaskRuns)
    .values({ name, requestedAt: at })
    .onConflictDoUpdate({ target: scheduledTaskRuns.name, set: { requestedAt: at } });
}

export function createScheduler(options: SchedulerOptions) {
  const { db, pool, log, tasks } = options;
  const tickMs = options.tickMs ?? 5_000;
  const maxConcurrent = options.maxConcurrent ?? Number.POSITIVE_INFINITY;
  if (!(maxConcurrent >= 1)) throw new Error(`maxConcurrent must be at least 1, got ${String(options.maxConcurrent)}`);
  const now = options.now ?? (() => new Date());
  const running = new Map<string, Promise<RunOutcome>>();
  const abort = new AbortController();
  let timer: NodeJS.Timeout | null = null;
  let ticking = false;
  let stopped = false;

  /** Runs one task if it is due (or `force`), under its advisory lock. */
  async function runTask(task: TaskDefinition, opts: { force?: boolean } = {}): Promise<RunOutcome> {
    let client: pg.PoolClient;
    try {
      client = await pool.connect();
    } catch (err) {
      log.error({ err, task: task.name }, 'scheduler: no database connection');
      return 'failed';
    }
    let locked = false;
    try {
      const res = await client.query<{ locked: boolean }>('select pg_try_advisory_lock($1, hashtext($2)) as locked', [
        LOCK_NAMESPACE,
        task.name,
      ]);
      locked = res.rows[0]?.locked === true;
      if (!locked) return 'locked';

      const started = now();
      const [row] = await db.select().from(scheduledTaskRuns).where(eq(scheduledTaskRuns.name, task.name));
      const state = row ? { lastStartedAt: row.lastStartedAt, requestedAt: row.requestedAt } : undefined;
      if (!opts.force && !isDue(task.schedule, state, started, await options.timeZone())) return 'not_due';
      const requested = Boolean(opts.force || state?.requestedAt);
      await db
        .insert(scheduledTaskRuns)
        .values({ name: task.name, lastStartedAt: started })
        .onConflictDoUpdate({ target: scheduledTaskRuns.name, set: { lastStartedAt: started, requestedAt: null } });

      try {
        const result = await task.run({ now: started, signal: abort.signal, requested });
        const summary = result === undefined ? null : String(result).slice(0, 500);
        await db
          .update(scheduledTaskRuns)
          .set({ lastFinishedAt: now(), lastOk: true, lastError: null, lastResult: summary })
          .where(eq(scheduledTaskRuns.name, task.name));
        return 'ran';
      } catch (err) {
        const message = (err as Error)?.message ?? String(err);
        log.error({ err, task: task.name }, 'scheduled task failed');
        await db
          .update(scheduledTaskRuns)
          .set({ lastFinishedAt: now(), lastOk: false, lastError: message.slice(0, 1000), lastResult: null })
          .where(eq(scheduledTaskRuns.name, task.name))
          .catch((e: unknown) => log.error({ err: e }, 'could not record task failure'));
        return 'failed';
      }
    } catch (err) {
      log.error({ err, task: task.name }, 'scheduler error');
      return 'failed';
    } finally {
      if (locked) {
        await client
          .query('select pg_advisory_unlock($1, hashtext($2))', [LOCK_NAMESPACE, task.name])
          .catch((err: unknown) => log.error({ err, task: task.name }, 'could not release task lock'));
      }
      client.release();
    }
  }

  /** Starts every due task that isn't already running in this process. Returns the started names. */
  async function tick(): Promise<string[]> {
    if (ticking || stopped) return [];
    ticking = true;
    try {
      const states = await readStates(db);
      const tz = await options.timeZone();
      const at = now();
      const started: string[] = [];
      for (const task of tasks) {
        if (running.size >= maxConcurrent) break;
        if (running.has(task.name) || !isDue(task.schedule, states.get(task.name), at, tz)) continue;
        const p = runTask(task).finally(() => running.delete(task.name));
        running.set(task.name, p);
        started.push(task.name);
      }
      return started;
    } catch (err) {
      log.error({ err }, 'scheduler tick failed');
      return [];
    } finally {
      ticking = false;
    }
  }

  return {
    tick,
    runTask,
    /** Waits for the tasks a tick started (tests). */
    async idle(): Promise<void> {
      await Promise.allSettled([...running.values()]);
    },
    start() {
      if (timer || stopped) return;
      void tick();
      timer = setInterval(() => void tick(), tickMs);
    },
    /** Stops scheduling, asks running tasks to finish and waits up to `graceMs` for them. */
    async stop(graceMs = 30_000): Promise<void> {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      abort.abort();
      const pending = [...running.values()];
      if (pending.length === 0) return;
      log.info({ tasks: [...running.keys()] }, 'waiting for running tasks');
      await Promise.race([Promise.allSettled(pending), new Promise((resolve) => setTimeout(resolve, graceMs).unref())]);
    },
  };
}

export type Scheduler = ReturnType<typeof createScheduler>;

/** Reads a task row (tests and the status screen). */
export async function getTaskRun(db: Database, name: string) {
  const [row] = await db.select().from(scheduledTaskRuns).where(eq(scheduledTaskRuns.name, name));
  return row ?? null;
}
