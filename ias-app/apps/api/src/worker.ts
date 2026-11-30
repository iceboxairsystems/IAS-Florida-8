/**
 * Background worker: sends queued notifications, day-before reminders,
 * maintenance reminders, membership checks and daily backups.
 * Owner: notifications agent. Run as a separate process: npm run worker
 */
import pino from 'pino';
import { loadConfig } from './config';
import { createDb } from './db/client';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL });
const handle = createDb(config.DATABASE_URL, { max: 4 });

log.info('worker started');

const shutdown = async () => {
  await handle.close();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
