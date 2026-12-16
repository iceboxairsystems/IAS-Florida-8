import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestContext } from '../../test/helpers';
import { createDb, type DbHandle } from '../db/client';
import type { Logger } from '../modules/notifications/providers';
import { LOCK_NAMESPACE, createScheduler, getTaskRun, isDue, requestTaskRun, type TaskDefinition } from './scheduler';
import { buildWorkerTasks, TASK_NAMES } from './tasks';

let t: TestContext;
let handle: DbHandle;
beforeAll(async () => {
  t = await setupTestApp();
  handle = createDb(t.config.DATABASE_URL, { max: 8 });
});
beforeEach(async () => t.reset());
afterAll(async () => {
  await handle.close();
  await t.close();
});

const errors: unknown[] = [];
const log: Logger = { info: () => {}, warn: () => {}, error: (obj) => errors.push(obj) };
const TZ = 'America/New_York';
const tz = async () => TZ;

function scheduler(tasks: TaskDefinition[], now?: () => Date) {
  return createScheduler({ db: handle.db, pool: handle.pool, log, tasks, timeZone: tz, ...(now ? { now } : {}) });
}

describe('isDue', () => {
  const at = (iso: string) => new Date(iso);

  it('handles intervals and explicit requests', () => {
    const every = { every: 60_000 };
    expect(isDue(every, undefined, at('2026-12-01T12:00:00Z'), TZ)).toBe(true);
    const state = { lastStartedAt: at('2026-12-01T12:00:00Z'), requestedAt: null };
    expect(isDue(every, state, at('2026-12-01T12:00:59Z'), TZ)).toBe(false);
    expect(isDue(every, state, at('2026-12-01T12:01:00Z'), TZ)).toBe(true);
    expect(isDue(every, { ...state, requestedAt: at('2026-12-01T12:00:30Z') }, at('2026-12-01T12:00:31Z'), TZ)).toBe(true);
  });

  it('runs daily tasks at the local time once a day, catching up after downtime', () => {
    const daily = { dailyAt: '03:00' };
    // 2:59 AM in Miami (07:59Z in winter): not yet.
    expect(isDue(daily, undefined, at('2026-12-01T07:59:00Z'), TZ)).toBe(false);
    expect(isDue(daily, undefined, at('2026-12-01T08:00:00Z'), TZ)).toBe(true);
    const ranToday = { lastStartedAt: at('2026-12-01T08:00:05Z'), requestedAt: null };
    expect(isDue(daily, ranToday, at('2026-12-01T20:00:00Z'), TZ)).toBe(false);
    // Worker down at 3 AM, back at 9 AM: runs now.
    const ranYesterday = { lastStartedAt: at('2026-11-30T08:00:05Z'), requestedAt: null };
    expect(isDue(daily, ranYesterday, at('2026-12-01T14:00:00Z'), TZ)).toBe(true);
    // A manual run at 1 AM doesn't replace the 3 AM run.
    const manualEarly = { lastStartedAt: at('2026-12-01T06:00:00Z'), requestedAt: null };
    expect(isDue(daily, manualEarly, at('2026-12-01T08:01:00Z'), TZ)).toBe(true);
    // Summer time: 3 AM EDT is 07:00Z.
    expect(isDue(daily, undefined, at('2026-07-01T07:00:00Z'), TZ)).toBe(true);
    expect(isDue(daily, undefined, at('2026-07-01T06:59:00Z'), TZ)).toBe(false);
  });
});

describe('scheduler', () => {
  it('runs due tasks, records the result and does not repeat them before their interval', async () => {
    let runs = 0;
    const s = scheduler([{ name: 'count', schedule: { every: 60_000 }, run: async () => `run ${++runs}` }]);
    expect(await s.tick()).toEqual(['count']);
    await s.idle();
    expect(await s.tick()).toEqual([]);
    await s.idle();
    expect(runs).toBe(1);
    const row = await getTaskRun(handle.db, 'count');
    expect(row).toMatchObject({ lastOk: true, lastResult: 'run 1', lastError: null });
    expect(row!.lastFinishedAt).toBeInstanceOf(Date);
  });

  it('skips a task another worker holds the advisory lock for', async () => {
    let runs = 0;
    const task: TaskDefinition = { name: 'locked-task', schedule: { every: 1000 }, run: async () => void runs++ };
    const other = await handle.pool.connect();
    try {
      await other.query('select pg_advisory_lock($1, hashtext($2))', [LOCK_NAMESPACE, 'locked-task']);
      const s = scheduler([task]);
      expect(await s.runTask(task)).toBe('locked');
      expect(runs).toBe(0);
      await other.query('select pg_advisory_unlock($1, hashtext($2))', [LOCK_NAMESPACE, 'locked-task']);
      expect(await s.runTask(task)).toBe('ran');
      expect(runs).toBe(1);
    } finally {
      other.release();
    }
  });

  it('runs a task once when two workers tick at the same time', async () => {
    let runs = 0;
    const task: TaskDefinition = {
      name: 'shared',
      schedule: { every: 60_000 },
      run: async () => {
        runs += 1;
        await new Promise((r) => setTimeout(r, 100));
      },
    };
    const a = scheduler([task]);
    const b = scheduler([task]);
    await Promise.all([a.tick(), b.tick()]);
    await Promise.all([a.idle(), b.idle()]);
    // Whichever lost the race either saw the lock or found the task no longer due.
    expect(runs).toBe(1);
  });

  it('records a failing task and keeps running the others', async () => {
    errors.length = 0;
    let ok = 0;
    const s = scheduler([
      { name: 'boom', schedule: { every: 1000 }, run: async () => Promise.reject(new Error('provider down')) },
      { name: 'fine', schedule: { every: 1000 }, run: async () => void ok++ },
    ]);
    await s.tick();
    await s.idle();
    expect(ok).toBe(1);
    expect(await getTaskRun(handle.db, 'boom')).toMatchObject({ lastOk: false, lastError: 'provider down' });
    expect(errors.length).toBeGreaterThan(0);
  });

  it('runs a requested task on the next tick and tells it so', async () => {
    const seen: boolean[] = [];
    const s = scheduler([{ name: TASK_NAMES.backup, schedule: { dailyAt: '03:00' }, run: async ({ requested }) => void seen.push(requested) }], () =>
      new Date('2026-12-01T17:00:00Z'),
    );
    await s.runTask({ name: TASK_NAMES.backup, schedule: { dailyAt: '03:00' }, run: async () => {} }); // today's scheduled run happened
    expect(await s.tick()).toEqual([]);
    await requestTaskRun(handle.db, TASK_NAMES.backup);
    expect(await s.tick()).toEqual([TASK_NAMES.backup]);
    await s.idle();
    expect(seen).toEqual([true]);
    expect((await getTaskRun(handle.db, TASK_NAMES.backup))!.requestedAt).toBeNull();
    expect(await s.tick()).toEqual([]);
  });

  it('waits for running tasks when stopping and aborts their signal', async () => {
    let aborted = false;
    let finished = false;
    const s = scheduler([
      {
        name: 'slow',
        schedule: { every: 60_000 },
        run: async ({ signal }) => {
          await new Promise((r) => setTimeout(r, 150));
          aborted = signal.aborted;
          finished = true;
        },
      },
    ]);
    s.start();
    await new Promise((r) => setTimeout(r, 30));
    await s.stop(5_000);
    expect(finished).toBe(true);
    expect(aborted).toBe(true);
    expect(await s.tick()).toEqual([]);
  });

  it('starts at most maxConcurrent tasks per tick; the rest wait for the following ticks', async () => {
    const started: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = (name: string): TaskDefinition => ({
      name,
      schedule: { every: 60_000 },
      run: async () => {
        started.push(name);
        await gate;
      },
    });
    const s = createScheduler({ db: handle.db, pool: handle.pool, log, tasks: [slow('one'), slow('two'), slow('three')], timeZone: tz, maxConcurrent: 2 });
    expect(await s.tick()).toEqual(['one', 'two']);
    // Both slots are busy: nothing else starts until one of them finishes.
    await new Promise((r) => setTimeout(r, 50));
    expect(await s.tick()).toEqual([]);
    release();
    await s.idle();
    expect(await s.tick()).toEqual(['three']);
    await s.idle();
    expect(started).toEqual(['one', 'two', 'three']);
    expect(() => createScheduler({ db: handle.db, pool: handle.pool, log, tasks: [], timeZone: tz, maxConcurrent: 0 })).toThrow(/at least 1/);
  });

  it('defines the worker tasks with their schedules', () => {
    const tasks = buildWorkerTasks({
      config: t.config,
      db: handle.db,
      log: t.app.log,
      storage: t.app.deps.storage,
      providers: {
        sms: { name: 'x', send: async () => ({ providerMessageId: 'x' }) },
        email: { name: 'x', send: async () => ({ providerMessageId: 'x' }) },
        push: { name: 'x', send: async () => ({ providerMessageId: 'x' }) },
      },
    });
    expect(Object.fromEntries(tasks.map((task) => [task.name, task.schedule]))).toEqual({
      outbox: { every: 15_000 },
      autopay: { every: 600_000 },
      'visit-reminders': { every: 3_600_000 },
      'expire-estimates': { every: 3_600_000 },
      'maintenance-reminders': { dailyAt: '09:10' },
      'end-memberships': { every: 3_600_000 },
      backup: { dailyAt: '03:00' },
      cleanup: { dailyAt: '04:30' },
    });
  });
});
