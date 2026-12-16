import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { BusinessSettings } from '@ias/shared';
import { id, timestamps, ts } from './columns';
import {
  actorTypeEnum,
  languageEnum,
  notificationChannelEnum,
  notificationKeyEnum,
  notificationStatusEnum,
} from './enums';
import { customers } from './customers';
import { staffUsers } from './staff';

/**
 * Append-only audit trail of sensitive actions (sign-ins, approvals, money,
 * permission changes). A trigger blocks UPDATE and DELETE.
 * Never put secrets, codes or full card data in `metadata`.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    at: ts().notNull().defaultNow(),
    actorType: actorTypeEnum().notNull(),
    actorId: uuid(),
    action: text().notNull(),
    entityType: text(),
    entityId: uuid(),
    ip: text(),
    requestId: text(),
    metadata: jsonb().$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [index('audit_log_entity_idx').on(t.entityType, t.entityId), index('audit_log_at_idx').on(t.at)],
);

/** Single row (id = 1) holding the owner-editable business rules. */
export const businessSettings = pgTable(
  'business_settings',
  {
    id: integer().primaryKey().default(1),
    values: jsonb().$type<BusinessSettings>().notNull(),
    updatedById: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [check('business_settings_single_row_check', sql`${t.id} = 1`)],
);

/** Editable text for each automatic message, per channel and language. */
export const notificationTemplates = pgTable(
  'notification_templates',
  {
    id: id(),
    key: notificationKeyEnum().notNull(),
    channel: notificationChannelEnum().notNull(),
    language: languageEnum().notNull(),
    /** Email subject or push title. */
    subject: text(),
    /** Text with {{placeholders}}. */
    body: text().notNull(),
    enabled: boolean().notNull().default(true),
    updatedById: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [uniqueIndex('notification_templates_key').on(t.key, t.channel, t.language)],
);

/** Outbox of messages. A worker sends them; rows are never deleted so there is a record. */
export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    key: notificationKeyEnum().notNull(),
    channel: notificationChannelEnum().notNull(),
    language: languageEnum().notNull(),
    customerId: uuid().references(() => customers.id, { onDelete: 'set null' }),
    /** E.164 phone, email or push token. */
    destination: text().notNull(),
    subject: text(),
    /** Plain text: the SMS, the push body or the email's text version. */
    body: text().notNull(),
    /** Email only: the branded HTML version, rendered when queued. */
    htmlBody: text(),
    status: notificationStatusEnum().notNull().default('queued'),
    /** Why it was skipped: no consent, template off, missing destination... */
    skipReason: text(),
    attempts: integer().notNull().default(0),
    lastError: text(),
    providerMessageId: text(),
    sendAfter: ts().notNull().defaultNow(),
    sentAt: ts(),
    /** Prevents duplicates, e.g. "visit_reminder:<jobId>:<date>". */
    dedupeKey: text(),
    relatedEntityType: text(),
    relatedEntityId: uuid(),
    ...timestamps(),
  },
  (t) => [
    index('notifications_queue_idx').on(t.status, t.sendAfter),
    uniqueIndex('notifications_dedupe_key').on(t.dedupeKey),
    index('notifications_customer_idx').on(t.customerId),
  ],
);

/** Stripe webhook events already processed (idempotency). */
export const stripeEvents = pgTable('stripe_events', {
  id: text().primaryKey(),
  type: text().notNull(),
  receivedAt: ts().notNull().defaultNow(),
  processedAt: ts(),
  error: text(),
});

/** Record of each automatic backup. */
export const backupRuns = pgTable('backup_runs', {
  id: id(),
  startedAt: ts().notNull().defaultNow(),
  finishedAt: ts(),
  ok: boolean(),
  storageKey: text(),
  byteSize: bigint({ mode: 'number' }),
  sha256: text(),
  error: text(),
  /** "schedule" (worker), "manual" (owner pressed "Back up now") or "cli" (scripts/backup.ts). */
  trigger: text().notNull().default('schedule'),
});

/** Lightweight leader lock / last-run bookkeeping for scheduled jobs. */
export const scheduledTaskRuns = pgTable('scheduled_task_runs', {
  name: text().primaryKey(),
  lastStartedAt: ts(),
  lastFinishedAt: ts(),
  lastOk: boolean(),
  lastError: text(),
  /** Short summary of the last run, e.g. "sent 3, failed 0". */
  lastResult: text(),
  /** Set by the API to ask the worker to run this task now (e.g. "Back up now"). */
  requestedAt: ts(),
});
