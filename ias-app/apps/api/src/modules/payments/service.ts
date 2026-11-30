/**
 * Payments. Owner: payments agent.
 * Cross-module contract (keep these signatures):
 */
import type { DbOrTx } from '../../db/client';

/**
 * Called by the invoices module right after an invoice is issued (status
 * draft -> open). If the customer has autopay on, queue the charge.
 * Must never throw for business reasons (log and leave the invoice open).
 */
export async function onInvoiceIssued(_db: DbOrTx, _invoiceId: string): Promise<void> {}

/**
 * Worker task: charges invoices queued for autopay (off-session Stripe
 * PaymentIntents), with retries. Never called inside a request.
 */
export async function processAutopayQueue(_deps: import('../../context').AppDeps): Promise<number> {
  return 0;
}
