/**
 * Payments. Owner: payments agent.
 * Cross-module contract (keep these signatures): onInvoiceIssued, processAutopayQueue.
 * The implementation lives in autopay.ts, intents.ts, methods.ts and webhooks.ts.
 */
import type { DbOrTx } from '../../db/client';
import { queueAutopayForInvoice, runAutopayQueue } from './autopay';

/**
 * Called by the invoices module right after an invoice is issued (status
 * draft -> open). If the customer has autopay on, queue the charge.
 * Must never throw for business reasons (log and leave the invoice open).
 * Makes no Stripe calls: safe inside the caller's transaction.
 */
export async function onInvoiceIssued(db: DbOrTx, invoiceId: string): Promise<void> {
  await queueAutopayForInvoice(db, invoiceId);
}

/**
 * Worker task: charges invoices queued for autopay (off-session Stripe
 * PaymentIntents), with retries. Never called inside a request.
 */
export async function processAutopayQueue(deps: import('../../context').AppDeps): Promise<number> {
  return runAutopayQueue(deps);
}

export { invoiceBalance, ensureStripeCustomer } from './core';
