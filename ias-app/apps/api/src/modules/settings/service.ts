/** Business settings: read, validate, save with an audited diff. */
import { eq } from 'drizzle-orm';
import type { BusinessSettings, BusinessSettingsDto } from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import { businessSettings, staffUsers } from '../../db/schema';
import { getSettings } from '../../lib/settings';

export async function getSettingsDto(db: DbOrTx): Promise<BusinessSettingsDto> {
  const settings = await getSettings(db);
  const [row] = await db
    .select({ updatedAt: businessSettings.updatedAt, byId: staffUsers.id, byName: staffUsers.name })
    .from(businessSettings)
    .leftJoin(staffUsers, eq(staffUsers.id, businessSettings.updatedById))
    .where(eq(businessSettings.id, 1));
  return {
    settings,
    updatedAt: row?.updatedAt.toISOString() ?? null,
    updatedBy: row?.byId && row.byName ? { id: row.byId, name: row.byName } : null,
  };
}

/** Changed settings as { key: { from, to } } (deep comparison of JSON values). */
export function diffSettings(before: BusinessSettings, after: BusinessSettings): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(after) as (keyof BusinessSettings)[]) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changes[key] = { from: before[key], to: after[key] };
  }
  return changes;
}
