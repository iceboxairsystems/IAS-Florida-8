/**
 * The worker's scheduled tasks. Times are local (business time zone).
 *
 *   outbox                 every 15 s   send queued messages
 *   autopay                every 10 min charge invoices queued for autopay (payments module)
 *   visit-reminders        hourly       day-before reminders, queued 9 AM–8 PM
 *   expire-estimates       hourly       sent estimates past their validity (estimates module)
 *   maintenance-reminders  daily 09:10  membership maintenance due (memberships module)
 *   end-memberships        hourly       memberships billed by invoice whose scheduled cancellation date came
 *   backup                 daily 03:00  encrypted database backup (+ "Back up now")
 *   cleanup                daily 04:30  expired sessions, codes and tokens
 */
import type { AppConfig } from '../config';
import type { AppDeps } from '../context';
import type { Database } from '../db/client';
import type { Storage } from '../lib/storage';
import { expireEstimates } from '../modules/estimates/service';
import { endMembershipsAtPeriodEnd } from '../modules/memberships/billing';
import { generateMaintenanceReminders } from '../modules/memberships/service';
import type { Logger, Providers } from '../modules/notifications/providers';
import { processAutopayQueue } from '../modules/payments/service';
import { runBackup } from './backup';
import { cleanupExpired } from './cleanup';
import { processOutbox } from './outbox';
import { queueVisitReminders } from './reminders';
import type { TaskDefinition } from './scheduler';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export const TASK_NAMES = {
  outbox: 'outbox',
  autopay: 'autopay',
  visitReminders: 'visit-reminders',
  expireEstimates: 'expire-estimates',
  maintenanceReminders: 'maintenance-reminders',
  endMemberships: 'end-memberships',
  backup: 'backup',
  cleanup: 'cleanup',
} as const;

export interface WorkerTaskDeps {
  config: AppConfig;
  db: Database;
  log: AppDeps['log'] & Logger;
  storage: Storage;
  providers: Providers;
}

export function buildWorkerTasks(deps: WorkerTaskDeps): TaskDefinition[] {
  const { config, db, log, providers } = deps;
  const appDeps: AppDeps = { config, db, log, storage: deps.storage };
  return [
    {
      name: TASK_NAMES.outbox,
      schedule: { every: 15_000 },
      run: async () => {
        const r = await processOutbox({ db, providers, log });
        return `sent ${r.sent}, retried ${r.retried}, failed ${r.failed}, skipped ${r.skipped}, deferred ${r.deferred}`;
      },
    },
    {
      name: TASK_NAMES.autopay,
      schedule: { every: 10 * MINUTE },
      run: async () => `charged ${await processAutopayQueue(appDeps)}`,
    },
    {
      name: TASK_NAMES.visitReminders,
      schedule: { every: HOUR },
      run: async ({ now }) => `queued ${await queueVisitReminders(db, { now })}`,
    },
    {
      name: TASK_NAMES.expireEstimates,
      schedule: { every: HOUR },
      run: async ({ now }) => `expired ${await expireEstimates(db, now)}`,
    },
    {
      name: TASK_NAMES.maintenanceReminders,
      schedule: { dailyAt: '09:10' },
      run: async ({ now }) => `queued ${await generateMaintenanceReminders(db, now)}`,
    },
    {
      name: TASK_NAMES.endMemberships,
      schedule: { every: HOUR },
      run: async ({ now }) => `ended ${await endMembershipsAtPeriodEnd(db, now)}`,
    },
    {
      name: TASK_NAMES.backup,
      schedule: { dailyAt: '03:00' },
      run: async ({ requested }) => {
        const r = await runBackup({ config, db, log, trigger: requested ? 'manual' : 'schedule' });
        return `${r.storageKey} (${r.byteSize} bytes)${r.pruned.length ? `, pruned ${r.pruned.length}` : ''}`;
      },
    },
    {
      name: TASK_NAMES.cleanup,
      schedule: { dailyAt: '04:30' },
      run: async ({ now }) => {
        const r = await cleanupExpired(db, now);
        return `sessions ${r.sessions}, codes ${r.otpCodes}, tokens ${r.actionTokens}, devices ${r.pushDevices}`;
      },
    },
  ];
}
