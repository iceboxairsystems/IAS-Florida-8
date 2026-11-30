import { eq } from 'drizzle-orm';
import { DEFAULT_SETTINGS, type BusinessSettings } from '@ias/shared';
import type { DbOrTx } from '../db/client';
import { businessSettings } from '../db/schema';

/**
 * Current business settings, merged over the defaults so newly added
 * settings always have a value. Cheap enough to call per request.
 */
export async function getSettings(db: DbOrTx): Promise<BusinessSettings> {
  const [row] = await db.select().from(businessSettings).where(eq(businessSettings.id, 1));
  return { ...DEFAULT_SETTINGS, ...(row?.values ?? {}) };
}

export async function saveSettings(db: DbOrTx, values: BusinessSettings, staffUserId: string | null): Promise<void> {
  await db
    .insert(businessSettings)
    .values({ id: 1, values, updatedById: staffUserId, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: businessSettings.id,
      set: { values, updatedById: staffUserId, updatedAt: new Date() },
    });
}
