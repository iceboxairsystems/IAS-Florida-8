/**
 * The e2e stand-in for the worker's outbox task: sends queued messages every
 * half second (the real worker waits 15 s) through the console providers, and
 * appends each one as a JSON line to MESSAGE_LOG so tests can read sign-in
 * codes and check what customers were told.
 *
 * Run with: node --import ./e2e/support/clock.mjs --import tsx e2e/support/outbox-runner.ts
 */
import { appendFileSync } from 'node:fs';
import { createDb } from '../../apps/api/src/db/client';
import { processOutbox } from '../../apps/api/src/jobs/outbox';
import { createConsoleEmail, createConsolePush, createConsoleSms } from '../../apps/api/src/modules/notifications/providers/console';
import type { Logger } from '../../apps/api/src/modules/notifications/providers';
import { DATABASE_URL, MESSAGE_LOG } from './env';

const url = process.env.DATABASE_URL ?? DATABASE_URL;
const handle = createDb(url, { max: 4 });

const write = (level: string, obj: object, msg?: string) => {
  appendFileSync(MESSAGE_LOG, `${JSON.stringify({ level, at: new Date().toISOString(), msg, ...obj })}\n`);
};
const log: Logger = {
  info: (obj, msg) => write('info', obj, msg),
  warn: (obj, msg) => write('warn', obj, msg),
  error: (obj, msg) => write('error', obj, msg),
};

const providers = {
  sms: createConsoleSms(log, false),
  email: createConsoleEmail(log, false),
  push: createConsolePush(log, false),
};

let stopping = false;
const stop = async () => {
  stopping = true;
  await handle.close();
  process.exit(0);
};
process.on('SIGTERM', () => void stop());
process.on('SIGINT', () => void stop());

while (!stopping) {
  try {
    await processOutbox({ db: handle.db, providers, log });
  } catch (err) {
    write('error', { err: String(err) }, 'outbox run failed');
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
}
