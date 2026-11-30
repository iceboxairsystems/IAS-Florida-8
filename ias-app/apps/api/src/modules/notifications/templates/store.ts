/**
 * Effective templates: the owner's edits (`notification_templates` rows) over
 * the built-in defaults. A row with the default text and `enabled = true` is
 * the same as no row, so "reset" simply deletes it.
 */
import { and, eq } from 'drizzle-orm';
import {
  LANGUAGES,
  NOTIFICATION_KEY_CHANNELS,
  NOTIFICATION_KEYS,
  type Language,
  type NotificationChannel,
  type NotificationKey,
} from '@ias/shared';
import type { DbOrTx } from '../../../db/client';
import { notificationTemplates } from '../../../db/schema';
import { getDefaultTemplate } from './defaults';
import type { TemplateText } from './render';

type TemplateRow = typeof notificationTemplates.$inferSelect;

export interface EffectiveTemplate extends TemplateText {
  key: NotificationKey;
  channel: NotificationChannel;
  language: Language;
  enabled: boolean;
  customized: boolean;
  defaults: TemplateText;
  updatedAt: Date | null;
}

const slot = (channel: NotificationChannel, language: Language) => `${channel}:${language}`;

function merge(
  key: NotificationKey,
  channel: NotificationChannel,
  language: Language,
  row: TemplateRow | undefined,
): EffectiveTemplate | null {
  const defaults = getDefaultTemplate(key, channel, language);
  if (!defaults) return null;
  const subject = row ? (row.subject ?? null) : defaults.subject;
  const body = row ? row.body : defaults.body;
  return {
    key,
    channel,
    language,
    subject,
    body,
    enabled: row ? row.enabled : true,
    customized: (subject ?? '') !== (defaults.subject ?? '') || body !== defaults.body,
    defaults,
    updatedAt: row?.updatedAt ?? null,
  };
}

/** All effective templates of one message, by "channel:language". One query. */
export async function loadKeyTemplates(db: DbOrTx, key: NotificationKey): Promise<Map<string, EffectiveTemplate>> {
  const rows = await db.select().from(notificationTemplates).where(eq(notificationTemplates.key, key));
  const byslot = new Map(rows.map((r) => [slot(r.channel, r.language), r]));
  const out = new Map<string, EffectiveTemplate>();
  for (const channel of NOTIFICATION_KEY_CHANNELS[key]) {
    for (const language of LANGUAGES) {
      const merged = merge(key, channel, language, byslot.get(slot(channel, language)));
      if (merged) out.set(slot(channel, language), merged);
    }
  }
  return out;
}

export function pickTemplate(
  templates: Map<string, EffectiveTemplate>,
  channel: NotificationChannel,
  language: Language,
): EffectiveTemplate | null {
  return templates.get(slot(channel, language)) ?? null;
}

export async function getEffectiveTemplate(
  db: DbOrTx,
  key: NotificationKey,
  channel: NotificationChannel,
  language: Language,
): Promise<EffectiveTemplate | null> {
  const [row] = await db
    .select()
    .from(notificationTemplates)
    .where(
      and(
        eq(notificationTemplates.key, key),
        eq(notificationTemplates.channel, channel),
        eq(notificationTemplates.language, language),
      ),
    );
  return merge(key, channel, language, row);
}

/** Every message × channel × language, in a stable order for the settings screen. */
export async function listEffectiveTemplates(db: DbOrTx): Promise<EffectiveTemplate[]> {
  const rows = await db.select().from(notificationTemplates);
  const byslot = new Map(rows.map((r) => [`${r.key}:${slot(r.channel, r.language)}`, r]));
  const out: EffectiveTemplate[] = [];
  for (const key of NOTIFICATION_KEYS) {
    for (const channel of NOTIFICATION_KEY_CHANNELS[key]) {
      for (const language of LANGUAGES) {
        const merged = merge(key, channel, language, byslot.get(`${key}:${slot(channel, language)}`));
        if (merged) out.push(merged);
      }
    }
  }
  return out;
}

export async function upsertTemplate(
  db: DbOrTx,
  t: { key: NotificationKey; channel: NotificationChannel; language: Language },
  values: { subject: string | null; body: string; enabled: boolean },
  staffUserId: string | null,
): Promise<void> {
  await db
    .insert(notificationTemplates)
    .values({ ...t, ...values, updatedById: staffUserId })
    .onConflictDoUpdate({
      target: [notificationTemplates.key, notificationTemplates.channel, notificationTemplates.language],
      set: { ...values, updatedById: staffUserId, updatedAt: new Date() },
    });
}

export async function deleteTemplateOverride(
  db: DbOrTx,
  t: { key: NotificationKey; channel: NotificationChannel; language: Language },
): Promise<void> {
  await db
    .delete(notificationTemplates)
    .where(
      and(
        eq(notificationTemplates.key, t.key),
        eq(notificationTemplates.channel, t.channel),
        eq(notificationTemplates.language, t.language),
      ),
    );
}
