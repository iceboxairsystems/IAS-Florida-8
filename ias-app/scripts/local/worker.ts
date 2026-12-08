/**
 * Background worker of `npm run local` (demo mode), run under tsx: the API's own
 * scheduled tasks (apps/api/src/jobs/tasks.ts) with two changes for a laptop:
 *
 *   - queued messages go out every second instead of every 15 s, so the
 *     customer app's sign-in code shows up in the terminal right away;
 *   - the daily encrypted backup is left out: backups belong to the server
 *     (the embedded PostgreSQL has no pg_dump and there is no backup bucket).
 *
 * Messages are "sent" by the console providers (SMS_PROVIDER=console...), which
 * print them as JSON lines; the launcher reads those lines and shows the codes.
 */
import pino from 'pino';
import { loadConfig } from '../../apps/api/src/config';
import { createDb } from '../../apps/api/src/db/client';
import { createScheduler, type TaskDefinition } from '../../apps/api/src/jobs/scheduler';
import { TASK_NAMES, buildWorkerTasks } from '../../apps/api/src/jobs/tasks';
import { getSettings } from '../../apps/api/src/lib/settings';
import { createStorage } from '../../apps/api/src/lib/storage';
import { createProviders } from '../../apps/api/src/modules/notifications/providers';

const OUTBOX_EVERY_MS = 1_000;

const config = loadConfig();
const log = pino({
  level: config.LOG_LEVEL,
  base: { service: 'ias-local-worker' },
  redact: {
    paths: ['password', 'token', '*.password', '*.token', '*.authorization'],
    censor: '[redacted]',
  },
});
// Every task holds one connection for its advisory lock while it runs, plus the ones it queries with:
// the pool must be larger than the number of tasks or a cold start deadlocks until the connection timeout.
const handle = createDb(config.DATABASE_URL, { max: 12 });
const providers = createProviders(config, log);
const storage = createStorage(config);

let cachedZone: { value: string; at: number } | null = null;
const timeZone = async () => {
  if (!cachedZone || Date.now() - cachedZone.at > 60_000) {
    cachedZone = { value: (await getSettings(handle.db)).timezone, at: Date.now() };
  }
  return cachedZone.value;
};

const tasks: TaskDefinition[] = buildWorkerTasks({ config, db: handle.db, log, storage, providers })
  .filter((task) => task.name !== TASK_NAMES.backup)
  .map((task) =>
    task.name === TASK_NAMES.outbox ? { ...task, schedule: { every: OUTBOX_EVERY_MS } } : task,
  );
const scheduler = createScheduler({
  db: handle.db,
  pool: handle.pool,
  log,
  tasks,
  timeZone,
  tickMs: OUTBOX_EVERY_MS,
});

process.on('unhandledRejection', (err) => log.error({ err }, 'unhandled rejection in worker'));
process.on('uncaughtException', (err) => log.error({ err }, 'uncaught exception in worker'));

let stopping = false;
const shutdown = async (signal: string) => {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, 'local worker stopping');
  await scheduler.stop(10_000);
  providers.push.close?.();
  await handle.close();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

scheduler.start();
log.info(
  { tasks: tasks.map((t) => t.name), sms: providers.sms.name, email: providers.email.name },
  'local worker started',
);
