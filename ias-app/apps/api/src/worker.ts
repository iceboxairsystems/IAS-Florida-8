/**
 * Background worker: sends queued notifications, day-before reminders,
 * maintenance reminders, autopay, estimate expiry, cleanup and daily
 * encrypted backups. Run as a separate process: npm run worker
 * (production: node dist/worker.js). Several workers may run at once: each
 * task takes a Postgres advisory lock, so only one of them runs it.
 * Owner: notifications agent. Schedules: src/jobs/tasks.ts.
 */
import pino from 'pino';
import { loadConfig } from './config';
import { createDb } from './db/client';
import { buildWorkerTasks } from './jobs/tasks';
import { createScheduler } from './jobs/scheduler';
import { getSettings } from './lib/settings';
import { createStorage } from './lib/storage';
import { createProviders } from './modules/notifications/providers';

const config = loadConfig();
const log = pino({
  level: config.LOG_LEVEL,
  base: { service: 'ias-worker' },
  redact: { paths: ['password', 'token', '*.password', '*.token', '*.authorization'], censor: '[redacted]' },
});
// Each running task holds one connection for its lock plus one for its queries; the scheduler runs at most
// WORKER_POOL_MAX / 2 tasks at a time so the lock connections can never starve the queries.
const handle = createDb(config.DATABASE_URL, { max: config.WORKER_POOL_MAX });
const providers = createProviders(config, log);
const storage = createStorage(config, { db: handle.db });

let cachedZone: { value: string; at: number } | null = null;
const timeZone = async () => {
  if (!cachedZone || Date.now() - cachedZone.at > 60_000) {
    cachedZone = { value: (await getSettings(handle.db)).timezone, at: Date.now() };
  }
  return cachedZone.value;
};

const tasks = buildWorkerTasks({ config, db: handle.db, log, storage, providers });
const scheduler = createScheduler({ db: handle.db, pool: handle.pool, log, tasks, timeZone, maxConcurrent: Math.max(1, Math.floor(config.WORKER_POOL_MAX / 2)) });

process.on('unhandledRejection', (err) => log.error({ err }, 'unhandled rejection in worker'));
process.on('uncaughtException', (err) => log.error({ err }, 'uncaught exception in worker'));

let stopping = false;
const shutdown = async (signal: string) => {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, 'worker stopping');
  await scheduler.stop(30_000);
  providers.push.close?.();
  await handle.close();
  log.info('worker stopped');
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

scheduler.start();
log.info(
  { tasks: tasks.map((t) => t.name), sms: providers.sms.name, email: providers.email.name, push: providers.push.name },
  'worker started',
);
