/**
 * Response mappers for the auth area. Never return raw rows: staff rows hold
 * password hashes, TOTP secrets and recovery code hashes.
 */
import {
  ROLE_PERMISSIONS,
  ROLES_REQUIRING_MFA,
  type AuthNextStep,
  type PortalWho,
  type StaffWho,
} from '@ias/shared';
import type { portalUsers, staffUsers } from '../../db/schema';

type StaffRow = typeof staffUsers.$inferSelect;
type PortalUserRow = typeof portalUsers.$inferSelect;

export function mfaRequiredFor(role: StaffRow['role']): boolean {
  return ROLES_REQUIRING_MFA.includes(role);
}

export function toStaffWho(staff: StaffRow, session: { mfaPending: boolean }): StaffWho {
  return {
    kind: 'staff',
    id: staff.id,
    name: staff.name,
    email: staff.email,
    role: staff.role,
    language: staff.language,
    permissions: [...ROLE_PERMISSIONS[staff.role]],
    mfa: {
      required: mfaRequiredFor(staff.role),
      enabled: staff.totpEnabled,
      pending: session.mfaPending,
      recoveryCodesLeft: staff.totpEnabled ? (staff.recoveryCodeHashes?.length ?? 0) : 0,
    },
  };
}

export function staffNextStep(staff: StaffRow, session: { mfaPending: boolean }): AuthNextStep {
  if (!session.mfaPending) return 'done';
  return staff.totpEnabled ? 'mfa_verify' : 'mfa_setup';
}

export function toPortalWho(user: PortalUserRow): PortalWho {
  return {
    kind: 'portal',
    id: user.id,
    name: user.name,
    status: user.status,
    customerId: user.customerId,
    language: user.language,
    phone: user.phone,
    email: user.email,
  };
}

export function portalNextStep(user: PortalUserRow): AuthNextStep {
  return user.status === 'active' && user.customerId ? 'done' : 'awaiting_approval';
}
