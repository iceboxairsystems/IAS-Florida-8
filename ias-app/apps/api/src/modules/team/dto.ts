/**
 * Response mappers for team members. Staff rows hold password hashes, TOTP
 * secrets and recovery code hashes: never return a row as is.
 */
import {
  ROLE_PERMISSIONS,
  ROLES_REQUIRING_MFA,
  type StaffMember,
  type StaffMemberBasic,
  type TeamMe,
} from '@ias/shared';
import type { staffUsers } from '../../db/schema';

type StaffRow = typeof staffUsers.$inferSelect;

export function toStaffMemberBasic(row: StaffRow): StaffMemberBasic {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    color: row.color,
    phone: row.phone,
    active: row.active,
  };
}

export function toStaffMember(row: StaffRow, now = new Date()): StaffMember {
  return {
    ...toStaffMemberBasic(row),
    email: row.email,
    language: row.language,
    invitePending: row.passwordHash === null,
    invitedAt: row.invitedAt?.toISOString() ?? null,
    mfaEnabled: row.totpEnabled,
    mfaRequired: ROLES_REQUIRING_MFA.includes(row.role),
    lockedUntil: row.lockedUntil && row.lockedUntil > now ? row.lockedUntil.toISOString() : null,
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toTeamMe(row: StaffRow): TeamMe {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    language: row.language,
    color: row.color,
    permissions: [...ROLE_PERMISSIONS[row.role]],
    mfaEnabled: row.totpEnabled,
    mfaRequired: ROLES_REQUIRING_MFA.includes(row.role),
    recoveryCodesLeft: row.totpEnabled ? (row.recoveryCodeHashes?.length ?? 0) : 0,
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    passwordChangedAt: row.passwordChangedAt?.toISOString() ?? null,
  };
}
