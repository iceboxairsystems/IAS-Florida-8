/** Response mappers for the notifications module. Push tokens are never returned. */
import {
  NOTIFICATION_REQUIRED_VARS,
  TEMPLATE_LIMITS,
  formatUsPhone,
  type NotificationDto,
  type NotificationTemplateDto,
  type PushDeviceDto,
  type PushPlatform,
} from '@ias/shared';
import type { notifications, pushDevices } from '../../db/schema';
import { SENSITIVE_KEYS } from './policy';
import { REDACTED_BODY } from './service';
import type { EffectiveTemplate } from './templates/store';
import { allowedVars } from './templates/validate';

export function toTemplateDto(t: EffectiveTemplate): NotificationTemplateDto {
  const limits = TEMPLATE_LIMITS[t.channel];
  return {
    key: t.key,
    channel: t.channel,
    language: t.language,
    subject: t.channel === 'sms' ? null : t.subject,
    body: t.body,
    enabled: t.enabled,
    customized: t.customized,
    defaultSubject: t.defaults.subject,
    defaultBody: t.defaults.body,
    variables: allowedVars(t.key),
    requiredVariables: [...(NOTIFICATION_REQUIRED_VARS[t.key] ?? [])],
    limits: { subjectMax: limits.subjectMax, bodyMax: limits.bodyMax, maxSmsSegments: limits.maxSmsSegments ?? null },
    updatedAt: t.updatedAt?.toISOString() ?? null,
  };
}

const PUSH_LABEL: Record<string, string> = { ios: 'iPhone', android: 'Android' };

export function toNotificationDto(
  row: typeof notifications.$inferSelect,
  devicePlatform?: string | null,
): NotificationDto {
  const destination =
    row.channel === 'push'
      ? (PUSH_LABEL[devicePlatform ?? ''] ?? 'Phone app')
      : row.channel === 'sms' && row.destination
        ? formatUsPhone(row.destination)
        : row.destination;
  return {
    id: row.id,
    key: row.key,
    channel: row.channel,
    language: row.language,
    destination,
    subject: SENSITIVE_KEYS.has(row.key) ? null : row.subject,
    body: SENSITIVE_KEYS.has(row.key) ? REDACTED_BODY : row.body,
    status: row.status,
    skipReason: row.skipReason,
    attempts: row.attempts,
    lastError: row.lastError,
    sendAfter: row.sendAfter.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    related: row.relatedEntityType && row.relatedEntityId ? { type: row.relatedEntityType, id: row.relatedEntityId } : null,
  };
}

export function toPushDeviceDto(row: typeof pushDevices.$inferSelect): PushDeviceDto {
  return {
    id: row.id,
    platform: row.platform as PushPlatform,
    createdAt: row.createdAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
  };
}

/** "(786) •••-7744" or "o•••@example.com" for responses that only confirm where something went. */
export function maskForDisplay(destination: string): string {
  if (destination.includes('@')) {
    const [user, domain] = destination.split('@');
    return `${(user ?? '').slice(0, 1)}•••@${domain ?? ''}`;
  }
  const m = /^\+1(\d{3})\d{3}(\d{4})$/.exec(destination);
  return m ? `(${m[1]}) •••-${m[2]}` : '•••';
}
