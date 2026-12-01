/**
 * Phones registered for push notifications. A token belongs to one person at
 * a time: registering it again (another sign-in on the same phone) moves it,
 * but only between accounts of the same kind (staff app and client app are
 * different apps, so their tokens never mix). This stops someone who learned
 * a staff phone's token from redirecting its notifications to a customer
 * account, or the other way round.
 */
import { and, desc, eq, notInArray } from 'drizzle-orm';
import type { RegisterPushDeviceInput } from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import { pushDevices } from '../../db/schema';
import { conflict } from '../../lib/errors';

export const MAX_DEVICES_PER_PERSON = 10;

export interface PushSubject {
  type: 'staff' | 'portal';
  id: string;
}

export async function registerPushDevice(
  db: DbOrTx,
  subject: PushSubject,
  input: RegisterPushDeviceInput,
): Promise<typeof pushDevices.$inferSelect> {
  const now = new Date();
  const [row] = await db
    .insert(pushDevices)
    .values({ subjectType: subject.type, subjectId: subject.id, platform: input.platform, token: input.token })
    .onConflictDoUpdate({
      target: pushDevices.token,
      set: { subjectId: subject.id, platform: input.platform, lastSeenAt: now },
      setWhere: eq(pushDevices.subjectType, subject.type),
    })
    .returning();
  if (!row) throw conflict('This device is registered to another app');
  // Keep only the most recent devices of this person.
  const keep = await db
    .select({ id: pushDevices.id })
    .from(pushDevices)
    .where(and(eq(pushDevices.subjectType, subject.type), eq(pushDevices.subjectId, subject.id)))
    .orderBy(desc(pushDevices.lastSeenAt))
    .limit(MAX_DEVICES_PER_PERSON);
  await db.delete(pushDevices).where(
    and(
      eq(pushDevices.subjectType, subject.type),
      eq(pushDevices.subjectId, subject.id),
      notInArray(
        pushDevices.id,
        keep.map((k) => k.id),
      ),
    ),
  );
  return row!;
}

/** Removes a device of this person (sign-out). Someone else's token is left alone. */
export async function unregisterPushDevice(db: DbOrTx, subject: PushSubject, token: string): Promise<void> {
  await db
    .delete(pushDevices)
    .where(and(eq(pushDevices.token, token), eq(pushDevices.subjectType, subject.type), eq(pushDevices.subjectId, subject.id)));
}
