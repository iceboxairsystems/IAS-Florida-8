/**
 * Memberships. Owner: payments agent.
 * Cross-module contract (keep these signatures):
 */
import type { PricingMembership } from '@ias/shared';
import type { DbOrTx } from '../../db/client';

/**
 * The membership that counts for pricing on `at` (Deep Freeze for homes),
 * or null. Used by the invoices module and shown on job/customer screens.
 */
export async function getPricingMembership(
  _db: DbOrTx,
  _customerId: string,
  _at: Date = new Date(),
): Promise<PricingMembership | null> {
  return null;
}

/** Called by the jobs module when a maintenance job under a membership is completed. */
export async function recordMaintenanceVisit(_db: DbOrTx, _membershipId: string, _jobId: string): Promise<void> {}

/**
 * Worker task: queues `maintenance_due` reminders for membership visits due
 * soon that have no job yet (deduplicated). Returns how many were queued.
 */
export async function generateMaintenanceReminders(_db: DbOrTx, _now: Date = new Date()): Promise<number> {
  return 0;
}
