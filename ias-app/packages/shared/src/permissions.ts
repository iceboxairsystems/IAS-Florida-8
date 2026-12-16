/**
 * What each staff role may do. The API enforces this on every request; the
 * team app uses the same table only to hide buttons a role can't use.
 *
 * Owner: everything, including costs and margins.
 * Dispatcher: customers, schedule, estimates and invoices, never costs.
 * Technician: only the jobs assigned to them (scoping is enforced by the API).
 * Customers never see costs; they use the client app, not these permissions.
 */
import type { StaffRole } from './enums';

export const PERMISSIONS = [
  'costs.view',
  'dashboard.office',
  'customers.read',
  'customers.write',
  'customers.delete',
  'registrations.approve',
  'requests.manage',
  'jobs.read_all',
  'jobs.schedule',
  'jobs.work',
  'estimates.write',
  'estimates.send',
  'invoices.write',
  'invoices.void',
  'payments.collect',
  'payments.record_offline',
  'payments.refund',
  'memberships.manage',
  /** Change an agreement's price or billing interval, or end a customer's membership (owner). */
  'memberships.terms',
  'pricebook.read',
  'pricebook.write',
  'team.manage',
  'settings.manage',
  'templates.manage',
  'reports.view',
  'exports.run',
  'audit.view',
  'backups.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const OWNER: readonly Permission[] = PERMISSIONS;

// Dispatchers create memberships and schedule maintenance but never re-price an agreement or end a
// membership ('memberships.terms', owner only).
const DISPATCHER: readonly Permission[] = [
  'dashboard.office',
  'customers.read',
  'customers.write',
  'registrations.approve',
  'requests.manage',
  'jobs.read_all',
  'jobs.schedule',
  'jobs.work',
  'estimates.write',
  'estimates.send',
  'invoices.write',
  'payments.collect',
  'payments.record_offline',
  'memberships.manage',
  'pricebook.read',
];

/** Technician permissions apply only to jobs assigned to them; the API checks the assignment. */
const TECHNICIAN: readonly Permission[] = [
  'jobs.work',
  'estimates.write',
  'estimates.send',
  'payments.collect',
  // Cash or check received on site, for their own jobs only.
  'payments.record_offline',
  'pricebook.read',
];

export const ROLE_PERMISSIONS: Record<StaffRole, readonly Permission[]> = {
  owner: OWNER,
  dispatcher: DISPATCHER,
  technician: TECHNICIAN,
};

export function can(role: StaffRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/** Roles that must use two-step verification to sign in. */
export const ROLES_REQUIRING_MFA: readonly StaffRole[] = ['owner', 'dispatcher'];
