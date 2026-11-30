/**
 * Public entry point other modules use to send automatic messages.
 * Owner: notifications agent.
 *
 * Rules the implementation follows:
 * - Resolve language, phone and email from the portal user, the customer (or
 *   its primary contact) or `to`. `to` values win over the records.
 * - Channels: the caller's `channels`, else text + email (+ push for messages
 *   the app shows). `login_code` only uses the channel(s) given in `to`;
 *   staff messages default to email.
 * - SMS only with recorded consent (customers / contacts / portal_users
 *   `smsConsent`), except `login_code` and staff messages, which the person
 *   asked for or are internal.
 * - Recorded as `skipped` with a reason (never sent) when: the owner turned
 *   the template off, there is no phone/email, there is no SMS consent, or the
 *   customer opted out of email. Push without a registered phone is simply
 *   not queued unless the caller asked only for push.
 * - Non-urgent text messages are held during quiet hours (9 PM–8 AM local) by
 *   moving `sendAfter` to 8 AM; login codes, "technician on the way" and
 *   payment receipts go out immediately.
 * - Rows are inserted into the `notifications` outbox inside the caller's
 *   transaction (`db` may be a transaction). `dedupeKey` makes the call
 *   idempotent: duplicates are ignored (ON CONFLICT DO NOTHING).
 * - Never calls SMS/email/push providers: the worker sends the outbox.
 */
import { createHash } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  normalizeEmail,
  normalizeUsPhone,
  type Language,
  type NotificationChannel,
  type NotificationKey,
} from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import { customerContacts, customers, notifications, portalUsers, pushDevices } from '../../db/schema';
import { getSettings } from '../../lib/settings';
import { globalTemplateVars } from './company';
import { CONSENT_EXEMPT_KEYS, SENSITIVE_KEYS, defaultChannels, hasTemplateFor, smsSendTime } from './policy';
import { renderMessage, type TemplateVars } from './templates/render';
import { loadKeyTemplates, pickTemplate } from './templates/store';
import { audienceOf } from './templates/validate';

export interface NotifyInput {
  key: NotificationKey;
  /** Resolves destination, language and consent from the customer record. */
  customerId?: string;
  /** Send to a specific portal user instead of the customer's main contact. */
  portalUserId?: string;
  /** Explicit destination (login codes, staff). */
  to?: { phone?: string | null; email?: string | null; language?: Language };
  /** Values for {{placeholders}} in the template. */
  vars: Record<string, string | number>;
  /** Default: every enabled channel for this key. */
  channels?: NotificationChannel[];
  sendAfter?: Date;
  /** Same key twice = only the first is queued. */
  dedupeKey?: string;
  related?: { type: string; id: string };
}

/** Why a message was recorded but not sent (`notifications.skip_reason`). */
export const SKIP_REASONS = {
  templateDisabled: 'template_disabled',
  noTemplate: 'no_template',
  noPhone: 'no_phone',
  invalidPhone: 'invalid_phone',
  noEmail: 'no_email',
  noSmsConsent: 'no_sms_consent',
  emailOptOut: 'email_opt_out',
  noPushDevice: 'no_push_device',
  recipientNotFound: 'recipient_not_found',
  optedOut: 'opted_out',
  pushNotConfigured: 'push_not_configured',
  deviceUnregistered: 'device_unregistered',
} as const;

/** Body stored for messages with codes or private links once they no longer need it. */
export const REDACTED_BODY = '[hidden: contains a code or private link]';

export interface NotifyResult {
  /** Rows inserted as queued (to be sent). */
  queued: number;
  /** Rows inserted as skipped. */
  skipped: number;
  /** Rows ignored because the dedupe key already existed. */
  duplicates: number;
  ids: string[];
}

interface PushTarget {
  token: string;
}

interface Recipient {
  found: boolean;
  customerId: string | null;
  language: Language;
  phone: string | null;
  phoneInvalid: boolean;
  smsConsent: boolean;
  email: string | null;
  emailOptOut: boolean;
  push: PushTarget[];
}

type NewNotification = typeof notifications.$inferInsert;

/** Queues an automatic message. See the rules at the top of this file. */
export async function notify(db: DbOrTx, input: NotifyInput): Promise<void> {
  await queueNotification(db, input);
}

/** Same as notify(), returning what happened (used by the worker and tests). */
export async function queueNotification(db: DbOrTx, input: NotifyInput): Promise<NotifyResult> {
  const { key } = input;
  const recipient = await resolveRecipient(db, input);
  const channels = unique(input.channels ?? (key === 'login_code' ? loginCodeChannels(input, recipient) : defaultChannels(key)));
  const explicit = new Set(input.channels ?? (key === 'login_code' ? channels : []));
  const templates = await loadKeyTemplates(db, key);
  const vars: TemplateVars = { ...input.vars, ...globalTemplateVars() };
  const wanted = input.sendAfter ?? new Date();
  const exempt = CONSENT_EXEMPT_KEYS.has(key);
  const sensitive = SENSITIVE_KEYS.has(key);
  const audience = audienceOf(key);
  let timeZone: string | null = null;

  const rows: NewNotification[] = [];
  const base = {
    key,
    language: recipient.language,
    customerId: recipient.customerId,
    relatedEntityType: input.related?.type ?? null,
    relatedEntityId: input.related?.id ?? null,
  };
  const dedupe = (suffix: string) => (input.dedupeKey ? `${input.dedupeKey}:${suffix}` : null);

  for (const channel of channels) {
    const skip = (reason: string, destination = '') =>
      rows.push({
        ...base,
        channel,
        destination,
        subject: null,
        body: sensitive ? REDACTED_BODY : `(${reason})`,
        status: 'skipped',
        skipReason: reason,
        sendAfter: wanted,
        dedupeKey: dedupe(channel),
      });

    if (!recipient.found) {
      skip(SKIP_REASONS.recipientNotFound);
      continue;
    }
    const template = hasTemplateFor(key, channel) ? pickTemplate(templates, channel, recipient.language) : null;
    if (!template) {
      if (explicit.has(channel)) skip(SKIP_REASONS.noTemplate);
      continue;
    }
    if (channel === 'push' && recipient.push.length === 0) {
      if (explicit.has('push')) skip(SKIP_REASONS.noPushDevice);
      continue;
    }
    const destination = channel === 'sms' ? (recipient.phone ?? '') : channel === 'email' ? (recipient.email ?? '') : '';
    if (!template.enabled) {
      skip(SKIP_REASONS.templateDisabled, destination);
      continue;
    }

    const rendered = renderMessage(channel, template, vars, { language: recipient.language, audience });
    const message = { subject: rendered.subject, body: rendered.body, htmlBody: rendered.html };

    if (channel === 'sms') {
      if (!recipient.phone) skip(recipient.phoneInvalid ? SKIP_REASONS.invalidPhone : SKIP_REASONS.noPhone);
      else if (!exempt && !recipient.smsConsent) skip(SKIP_REASONS.noSmsConsent, recipient.phone);
      else {
        timeZone ??= (await getSettings(db)).timezone;
        rows.push({
          ...base,
          ...message,
          channel,
          destination: recipient.phone,
          status: 'queued',
          sendAfter: smsSendTime(key, wanted, timeZone),
          dedupeKey: dedupe('sms'),
        });
      }
    } else if (channel === 'email') {
      if (!recipient.email) skip(SKIP_REASONS.noEmail);
      else if (!exempt && recipient.emailOptOut) skip(SKIP_REASONS.emailOptOut, recipient.email);
      else rows.push({ ...base, ...message, channel, destination: recipient.email, status: 'queued', sendAfter: wanted, dedupeKey: dedupe('email') });
    } else {
      for (const device of recipient.push) {
        rows.push({
          ...base,
          ...message,
          htmlBody: null,
          channel,
          destination: device.token,
          status: 'queued',
          sendAfter: wanted,
          dedupeKey: dedupe(`push:${createHash('sha256').update(device.token).digest('hex').slice(0, 16)}`),
        });
      }
    }
  }

  if (rows.length === 0) return { queued: 0, skipped: 0, duplicates: 0, ids: [] };
  const inserted = await db
    .insert(notifications)
    .values(rows)
    .onConflictDoNothing()
    .returning({ id: notifications.id, status: notifications.status });
  return {
    queued: inserted.filter((r) => r.status === 'queued').length,
    skipped: inserted.filter((r) => r.status === 'skipped').length,
    duplicates: rows.length - inserted.length,
    ids: inserted.map((r) => r.id),
  };
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

/** Login codes go only where the person asked: the phone and/or email in `to`. */
function loginCodeChannels(input: NotifyInput, recipient: Recipient): NotificationChannel[] {
  if (input.to) {
    const out: NotificationChannel[] = [];
    if (input.to.phone) out.push('sms');
    if (input.to.email) out.push('email');
    return out;
  }
  if (recipient.phone) return ['sms'];
  return recipient.email ? ['email'] : [];
}

function cleanEmail(value: string | null | undefined): string | null {
  if (!value) return null;
  const email = normalizeEmail(value);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** True when some record with this phone gave text-message consent. */
async function phoneHasConsent(db: DbOrTx, phone: string): Promise<boolean> {
  const result = await db.execute<{ ok: boolean }>(sql`
    select (
      exists (select 1 from ${customers} where ${customers.phone} = ${phone} and ${customers.smsConsent})
      or exists (select 1 from ${portalUsers} where ${portalUsers.phone} = ${phone} and ${portalUsers.smsConsent} and ${portalUsers.deletedAt} is null)
      or exists (select 1 from ${customerContacts} where ${customerContacts.phone} = ${phone} and ${customerContacts.smsConsent})
    ) as ok`);
  return result.rows[0]?.ok === true;
}

async function resolveRecipient(db: DbOrTx, input: NotifyInput): Promise<Recipient> {
  const exempt = CONSENT_EXEMPT_KEYS.has(input.key);
  let portalUser: typeof portalUsers.$inferSelect | null = null;
  let found = true;

  if (input.portalUserId) {
    const [row] = await db.select().from(portalUsers).where(eq(portalUsers.id, input.portalUserId));
    if (row && !row.deletedAt && row.status !== 'deleted') portalUser = row;
    else found = false;
  }
  const customerId = input.customerId ?? portalUser?.customerId ?? null;
  let customer: typeof customers.$inferSelect | null = null;
  if (customerId) {
    const [row] = await db.select().from(customers).where(eq(customers.id, customerId));
    customer = row ?? null;
    if (!customer && input.customerId) found = false;
  }
  if (!input.portalUserId && !input.customerId && !input.to) found = false;

  let contact: typeof customerContacts.$inferSelect | null = null;
  if (customer && !portalUser && (!customer.phone || !customer.email)) {
    const [row] = await db
      .select()
      .from(customerContacts)
      .where(eq(customerContacts.customerId, customer.id))
      .orderBy(desc(customerContacts.isPrimary), asc(customerContacts.createdAt))
      .limit(1);
    contact = row ?? null;
  }

  // Phone and its consent come from the same record.
  let rawPhone: string | null = null;
  let consent = false;
  if (input.to?.phone) {
    rawPhone = input.to.phone;
  } else if (portalUser) {
    rawPhone = portalUser.phone;
    consent = portalUser.smsConsent;
  } else if (customer?.phone) {
    rawPhone = customer.phone;
    consent = customer.smsConsent;
  } else if (contact?.phone) {
    rawPhone = contact.phone;
    consent = contact.smsConsent;
  }
  const phone = rawPhone ? normalizeUsPhone(rawPhone) : null;
  if (phone && input.to?.phone && !exempt) consent = await phoneHasConsent(db, phone);

  const email = cleanEmail(input.to?.email ?? portalUser?.email ?? customer?.email ?? contact?.email ?? null);
  const language: Language = input.to?.language ?? portalUser?.language ?? customer?.language ?? contact?.language ?? 'en';

  let push: PushTarget[] = [];
  if (portalUser) {
    push = await db
      .select({ token: pushDevices.token })
      .from(pushDevices)
      .where(and(eq(pushDevices.subjectType, 'portal'), eq(pushDevices.subjectId, portalUser.id)));
  } else if (customer) {
    const users = await db
      .select({ id: portalUsers.id })
      .from(portalUsers)
      .where(and(eq(portalUsers.customerId, customer.id), eq(portalUsers.status, 'active'), isNull(portalUsers.deletedAt)));
    if (users.length) {
      push = await db
        .select({ token: pushDevices.token })
        .from(pushDevices)
        .where(
          and(
            eq(pushDevices.subjectType, 'portal'),
            inArray(
              pushDevices.subjectId,
              users.map((u) => u.id),
            ),
          ),
        );
    }
  }

  return {
    found,
    customerId: customer?.id ?? null,
    language,
    phone,
    phoneInvalid: rawPhone !== null && phone === null,
    smsConsent: consent,
    email,
    emailOptOut: customer?.emailOptOut ?? false,
    push,
  };
}

/** Cancels queued text messages to a phone (after STOP). Returns how many. */
export async function cancelQueuedSms(db: DbOrTx, phone: string): Promise<number> {
  const rows = await db
    .update(notifications)
    .set({ status: 'skipped', skipReason: SKIP_REASONS.optedOut })
    .where(and(eq(notifications.channel, 'sms'), eq(notifications.destination, phone), eq(notifications.status, 'queued')))
    .returning({ id: notifications.id });
  return rows.length;
}

// Re-exported helpers other modules use to build template variables.
export { formatWindow, formatLongDate, formatShortDate } from './time';
