/**
 * Invoices. Owner: money agent.
 * Cross-module contract (keep these signatures):
 */
import type { DbOrTx } from '../../db/client';

/**
 * Called by the jobs module when a technician completes a job.
 * Builds the invoice automatically from the approved estimate option (if any)
 * plus the automatic fees/discounts from the pricing engine, issues it, and
 * returns its id. Returns null when nothing is billable.
 * Must be idempotent: calling it twice for the same job returns the existing invoice.
 */
export async function createInvoiceForCompletedJob(
  _db: DbOrTx,
  _jobId: string,
  _actorStaffId: string | null,
): Promise<{ invoiceId: string } | null> {
  return null;
}

/**
 * Called by the payments module after any payment change (succeeded, failed,
 * refunded). Recomputes amountPaidCents from the payments table and moves the
 * invoice between open / partially_paid / paid, setting paidAt.
 */
export async function recalculateInvoicePaymentStatus(_db: DbOrTx, _invoiceId: string): Promise<void> {}
