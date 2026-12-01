/**
 * API contract: team (staff accounts, roles, invites, own profile).
 * Routes live under /api/v1/team. Only the owner manages staff (`team.manage`);
 * the dispatcher sees active staff to assign work.
 */
import { z } from 'zod';
import { STAFF_ROLES, type Language, type StaffRole } from '../enums';
import type { Permission } from '../permissions';
import { emailSchema, languageSchema, usPhoneSchema } from './common';
import { loginPasswordSchema, newPasswordSchema } from './auth';

/** Calendar color, "#RRGGBB". */
export const staffColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Use a color like #0EA5E9')
  .transform((v) => v.toUpperCase());

export const staffRoleSchema = z.enum(STAFF_ROLES);

const staffNameSchema = z.string().trim().min(2, 'Enter a name').max(120);
/** "" or null clears the phone. */
const optionalPhoneSchema = z.preprocess((v) => (v === '' ? null : v), usPhoneSchema.nullable());

export const createStaffSchema = z.object({
  name: staffNameSchema,
  email: emailSchema,
  role: staffRoleSchema,
  phone: optionalPhoneSchema.optional(),
  color: staffColorSchema.optional(),
  language: languageSchema.default('en'),
});
export type CreateStaffInput = z.input<typeof createStaffSchema>;

export const updateStaffSchema = z
  .object({
    name: staffNameSchema.optional(),
    phone: optionalPhoneSchema.optional(),
    role: staffRoleSchema.optional(),
    color: staffColorSchema.optional(),
    active: z.boolean().optional(),
    language: languageSchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Nothing to change',
    path: ['_'],
  });
export type UpdateStaffInput = z.input<typeof updateStaffSchema>;

/** Own profile. Changing the password needs the current one and signs out other devices. */
export const updateMeSchema = z
  .object({
    name: staffNameSchema.optional(),
    phone: optionalPhoneSchema.optional(),
    language: languageSchema.optional(),
    currentPassword: loginPasswordSchema.optional(),
    newPassword: newPasswordSchema.optional(),
  })
  .refine((v) => v.newPassword === undefined || v.currentPassword !== undefined, {
    message: 'Enter your current password',
    path: ['currentPassword'],
  })
  .refine(
    (v) =>
      v.name !== undefined ||
      v.phone !== undefined ||
      v.language !== undefined ||
      v.newPassword !== undefined,
    {
      message: 'Nothing to change',
      path: ['_'],
    },
  );
export type UpdateMeInput = z.input<typeof updateMeSchema>;

/** What the dispatcher (and the schedule) sees about a team member. */
export interface StaffMemberBasic {
  id: string;
  name: string;
  role: StaffRole;
  color: string;
  phone: string | null;
  active: boolean;
}

/** Owner view: everything needed to manage the account (never secrets). */
export interface StaffMember extends StaffMemberBasic {
  email: string;
  language: Language;
  /** Invite sent but the person hasn't chosen a password yet. */
  invitePending: boolean;
  invitedAt: string | null;
  mfaEnabled: boolean;
  mfaRequired: boolean;
  /** Set while sign-in is locked after too many failed attempts. */
  lockedUntil: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface StaffListResponse {
  items: Array<StaffMember | StaffMemberBasic>;
}

export interface TeamMe {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: StaffRole;
  language: Language;
  color: string;
  permissions: Permission[];
  mfaEnabled: boolean;
  mfaRequired: boolean;
  recoveryCodesLeft: number;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
}
