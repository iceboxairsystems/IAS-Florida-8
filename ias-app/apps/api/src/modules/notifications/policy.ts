/**
 * Delivery rules for automatic messages: which channels each message uses by
 * default, which ones may go out at night, and which ones carry secrets.
 */
import { NOTIFICATION_KEY_CHANNELS, toLocal, type NotificationChannel, type NotificationKey } from '@ias/shared';
import { addDaysToDate, localTimeToInstant } from './time';

/** Staff messages: sent to employees, by email unless the caller asks for a text. */
export const STAFF_KEYS: ReadonlySet<NotificationKey> = new Set(['staff_invite', 'staff_password_reset']);

/**
 * Messages the person asked for themselves (or that are internal to the
 * team), so they don't need recorded text-message consent. The outcome of a
 * sign-up the person started is one of them: a single answer to their request.
 */
export const CONSENT_EXEMPT_KEYS: ReadonlySet<NotificationKey> = new Set([
  'login_code',
  'registration_rejected',
  'staff_invite',
  'staff_password_reset',
]);

/** Security messages: no "Reply STOP" footer required and the body is hidden once sent. */
export const SECURITY_KEYS: ReadonlySet<NotificationKey> = new Set(['login_code', 'staff_password_reset']);

/** Messages whose body contains a code or a private link: never shown in history, scrubbed after sending. */
export const SENSITIVE_KEYS: ReadonlySet<NotificationKey> = new Set(['login_code', 'staff_invite', 'staff_password_reset']);

/** Text messages that go out immediately even during quiet hours. */
export const URGENT_SMS_KEYS: ReadonlySet<NotificationKey> = new Set([
  'login_code',
  'tech_en_route',
  'payment_receipt',
  'staff_password_reset',
]);

/** No text messages between 9 PM and 8 AM local time (non-urgent ones wait until 8 AM). */
export const QUIET_HOURS = { startMinutes: 21 * 60, endMinutes: 8 * 60 } as const;

/** Channels used when the caller doesn't choose: text + email (+ push where the app has a template). */
export function defaultChannels(key: NotificationKey): NotificationChannel[] {
  if (STAFF_KEYS.has(key)) return ['email'];
  return [...NOTIFICATION_KEY_CHANNELS[key]];
}

export function hasTemplateFor(key: NotificationKey, channel: NotificationChannel): boolean {
  return NOTIFICATION_KEY_CHANNELS[key].includes(channel);
}

export function isQuietTime(instant: Date, timeZone: string): boolean {
  const { minutes } = toLocal(instant, timeZone);
  return minutes >= QUIET_HOURS.startMinutes || minutes < QUIET_HOURS.endMinutes;
}

/**
 * When a text message may be sent: `wanted` itself, or 8 AM local if `wanted`
 * falls in quiet hours (the same morning before 8 AM, the next morning after 9 PM).
 */
export function smsSendTime(key: NotificationKey, wanted: Date, timeZone: string): Date {
  if (URGENT_SMS_KEYS.has(key) || !isQuietTime(wanted, timeZone)) return wanted;
  const local = toLocal(wanted, timeZone);
  const day = local.minutes >= QUIET_HOURS.startMinutes ? addDaysToDate(local.date, 1) : local.date;
  return localTimeToInstant(day, QUIET_HOURS.endMinutes, timeZone);
}
