/**
 * Team members: create (with invite), change role/details, deactivate, reset
 * two-step verification, own profile.
 *
 * Guards that always hold:
 * - There is always at least one active owner (checked under a row lock).
 * - Nobody changes their own role or deactivates themselves.
 * - Changing someone's role or deactivating them signs them out everywhere.
 */
import { and, asc, desc, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { can, type Language, type StaffRole } from '@ias/shared';
import type { AppConfig } from '../../config';
import type { Database, DbOrTx } from '../../db/client';
import { staffUsers } from '../../db/schema';
import { conflict, forbidden, notFound } from '../../lib/errors';
import {
  auditAuth,
  changeOwnPassword,
  resetStaffMfa,
  revokeAllSessions,
  sendStaffInvite,
  voidActionTokens,
} from '../auth';
import type { StaffAuth } from '../../plugins/auth';

type StaffRow = typeof staffUsers.$inferSelect;

export interface TeamContext {
  db: Database;
  config: AppConfig;
  request: FastifyRequest;
}

/** Owner: everyone, active first. Others (dispatcher): active staff only. */
export async function listStaff(
  db: DbOrTx,
  viewerRole: StaffRole,
): Promise<{ rows: StaffRow[]; full: boolean }> {
  const full = can(viewerRole, 'team.manage');
  const rows = await db
    .select()
    .from(staffUsers)
    .where(full ? undefined : eq(staffUsers.active, true))
    .orderBy(desc(staffUsers.active), asc(staffUsers.name));
  return { rows, full };
}

export async function createStaff(
  ctx: TeamContext,
  input: {
    name: string;
    email: string;
    role: StaffRole;
    phone?: string | null | undefined;
    color?: string | undefined;
    language: Language;
  },
): Promise<StaffRow> {
  const { db, config, request } = ctx;
  return db.transaction(async (tx) => {
    const [taken] = await tx
      .select({ id: staffUsers.id })
      .from(staffUsers)
      .where(eq(staffUsers.email, input.email))
      .limit(1);
    if (taken) throw conflict('A team member with this email already exists');
    const [row] = await tx
      .insert(staffUsers)
      .values({
        name: input.name,
        email: input.email,
        role: input.role,
        phone: input.phone ?? null,
        language: input.language,
        ...(input.color ? { color: input.color } : {}),
      })
      .returning();
    await auditAuth(tx, request, {
      action: 'staff.created',
      entityType: 'staff_user',
      entityId: row!.id,
      metadata: { role: input.role },
    });
    await sendStaffInvite(tx, config, request, row!);
    const [fresh] = await tx.select().from(staffUsers).where(eq(staffUsers.id, row!.id));
    return fresh!;
  });
}

export interface UpdateStaffInput {
  name?: string | undefined;
  phone?: string | null | undefined;
  role?: StaffRole | undefined;
  color?: string | undefined;
  active?: boolean | undefined;
  language?: Language | undefined;
}

export async function updateStaff(
  ctx: TeamContext,
  actor: StaffAuth['staff'],
  id: string,
  input: UpdateStaffInput,
): Promise<StaffRow> {
  const { db, request } = ctx;
  return db.transaction(async (tx) => {
    // Lock the active owners first (same order in every request) so two owners
    // can't demote or deactivate each other at the same time.
    const owners = await tx
      .select({ id: staffUsers.id })
      .from(staffUsers)
      .where(and(eq(staffUsers.role, 'owner'), eq(staffUsers.active, true)))
      .orderBy(asc(staffUsers.id))
      .for('update');
    const [target] = await tx
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.id, id))
      .for('update')
      .limit(1);
    if (!target) throw notFound('Team member');

    const roleChanges = input.role !== undefined && input.role !== target.role;
    const deactivates = input.active === false && target.active;
    const reactivates = input.active === true && !target.active;
    if (roleChanges && target.id === actor.id) throw forbidden("You can't change your own role");
    if (deactivates && target.id === actor.id)
      throw forbidden("You can't deactivate your own account");
    const stopsBeingActiveOwner =
      target.role === 'owner' &&
      target.active &&
      ((roleChanges && input.role !== 'owner') || deactivates);
    if (stopsBeingActiveOwner && !owners.some((o) => o.id !== target.id)) {
      throw conflict('There must always be at least one active owner');
    }

    const changes: Partial<typeof staffUsers.$inferInsert> = {};
    const changed: string[] = [];
    if (input.name !== undefined && input.name !== target.name) {
      changes.name = input.name;
      changed.push('name');
    }
    if (input.phone !== undefined && input.phone !== target.phone) {
      changes.phone = input.phone;
      changed.push('phone');
    }
    if (input.color !== undefined && input.color !== target.color) {
      changes.color = input.color;
      changed.push('color');
    }
    if (input.language !== undefined && input.language !== target.language) {
      changes.language = input.language;
      changed.push('language');
    }
    if (roleChanges) changes.role = input.role;
    if (deactivates || reactivates) changes.active = input.active;
    if (!changed.length && !roleChanges && !deactivates && !reactivates) return target;

    const [updated] = await tx
      .update(staffUsers)
      .set(changes)
      .where(eq(staffUsers.id, id))
      .returning();

    if (changed.length) {
      await auditAuth(tx, request, {
        action: 'staff.updated',
        entityType: 'staff_user',
        entityId: id,
        metadata: { fields: changed },
      });
    }
    if (roleChanges) {
      // New permissions (and possibly a new two-step requirement) start with a fresh sign-in.
      const revoked = await revokeAllSessions(tx, 'staff', id);
      await auditAuth(tx, request, {
        action: 'staff.role_changed',
        entityType: 'staff_user',
        entityId: id,
        metadata: { from: target.role, to: input.role, sessionsRevoked: revoked },
      });
    }
    if (deactivates) {
      const revoked = await revokeAllSessions(tx, 'staff', id);
      await voidActionTokens(tx, id);
      await auditAuth(tx, request, {
        action: 'staff.deactivated',
        entityType: 'staff_user',
        entityId: id,
        metadata: { sessionsRevoked: revoked },
      });
    }
    if (reactivates) {
      await auditAuth(tx, request, {
        action: 'staff.reactivated',
        entityType: 'staff_user',
        entityId: id,
      });
    }
    return updated!;
  });
}

/** Owner turns off someone else's two-step verification (lost phone). They must set it up again. */
export async function resetMfaFor(
  ctx: TeamContext,
  actor: StaffAuth['staff'],
  id: string,
): Promise<StaffRow> {
  const { db, request } = ctx;
  if (id === actor.id) {
    throw forbidden(
      'To replace your own authenticator, set it up again from your profile, or ask another owner',
    );
  }
  return db.transaction(async (tx) => {
    const [target] = await tx
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.id, id))
      .for('update')
      .limit(1);
    if (!target) throw notFound('Team member');
    await resetStaffMfa(tx, id);
    await auditAuth(tx, request, {
      action: 'staff.mfa_reset',
      entityType: 'staff_user',
      entityId: id,
      metadata: { wasEnabled: target.totpEnabled },
    });
    const [fresh] = await tx.select().from(staffUsers).where(eq(staffUsers.id, id));
    return fresh!;
  });
}

export async function resendInvite(ctx: TeamContext, id: string): Promise<StaffRow> {
  const { db, config, request } = ctx;
  return db.transaction(async (tx) => {
    const [target] = await tx
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.id, id))
      .for('update')
      .limit(1);
    if (!target) throw notFound('Team member');
    if (!target.active) throw conflict('This team member is deactivated. Reactivate them first.');
    if (target.passwordHash)
      throw conflict(
        'This person already chose a password. They can use "Forgot password" instead.',
      );
    await sendStaffInvite(tx, config, request, target);
    const [fresh] = await tx.select().from(staffUsers).where(eq(staffUsers.id, id));
    return fresh!;
  });
}

export async function getMe(db: DbOrTx, staffId: string): Promise<StaffRow> {
  const [row] = await db.select().from(staffUsers).where(eq(staffUsers.id, staffId)).limit(1);
  if (!row) throw notFound('Team member');
  return row;
}

export interface UpdateMeInput {
  name?: string | undefined;
  phone?: string | null | undefined;
  language?: Language | undefined;
  currentPassword?: string | undefined;
  newPassword?: string | undefined;
}

/** Own profile. A password change is checked (and applied) first; it signs out the other sessions. */
export async function updateMe(
  ctx: TeamContext,
  auth: StaffAuth,
  input: UpdateMeInput,
): Promise<StaffRow> {
  const { db, request } = ctx;
  if (input.newPassword !== undefined) {
    await changeOwnPassword(ctx, auth, {
      currentPassword: input.currentPassword ?? '',
      newPassword: input.newPassword,
    });
  }
  const me = await getMe(db, auth.staff.id);
  const changes: Partial<typeof staffUsers.$inferInsert> = {};
  if (input.name !== undefined && input.name !== me.name) changes.name = input.name;
  if (input.phone !== undefined && input.phone !== me.phone) changes.phone = input.phone;
  if (input.language !== undefined && input.language !== me.language)
    changes.language = input.language;
  if (!Object.keys(changes).length) return me;
  const [updated] = await db
    .update(staffUsers)
    .set(changes)
    .where(eq(staffUsers.id, me.id))
    .returning();
  await auditAuth(db, request, {
    action: 'staff.profile_updated',
    entityType: 'staff_user',
    entityId: me.id,
    metadata: { fields: Object.keys(changes) },
  });
  return updated!;
}
