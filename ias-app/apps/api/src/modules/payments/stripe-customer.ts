/**
 * Stripe side of deleting a customer record (customers module, after its
 * transaction committed): detach the saved cards/bank accounts and delete the
 * Stripe Customer, so nothing chargeable outlives the record. Stripe errors
 * are logged and swallowed: the deletion here already happened, and an
 * orphaned Stripe customer is harmless compared with a failed request.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { AppDeps } from '../../context';
import { getStripe, isStripeConfigured, isStripeMissing } from '../../lib/stripe';

export interface StripeCustomerCleanupInput {
  stripeCustomerId: string | null;
  stripePaymentMethodIds: string[];
}

export interface StripeCustomerCleanupResult {
  /** False when Stripe is not configured or the customer had no Stripe record. */
  attempted: boolean;
  customerDeleted: boolean;
  methodsDetached: number;
}

export async function forgetStripeCustomer(
  deps: Pick<AppDeps, 'config'>,
  log: FastifyBaseLogger,
  input: StripeCustomerCleanupInput,
): Promise<StripeCustomerCleanupResult> {
  const none = { attempted: false, customerDeleted: false, methodsDetached: 0 };
  if (!input.stripeCustomerId || !isStripeConfigured(deps.config)) return none;
  const stripe = getStripe(deps.config);
  let methodsDetached = 0;
  for (const paymentMethodId of input.stripePaymentMethodIds) {
    try {
      await stripe.paymentMethods.detach(paymentMethodId);
      methodsDetached += 1;
    } catch (err) {
      if (isStripeMissing(err)) methodsDetached += 1;
      else log.warn({ err, paymentMethodId }, 'could not detach a payment method of a deleted customer');
    }
  }
  let customerDeleted = false;
  try {
    await stripe.customers.del(input.stripeCustomerId);
    customerDeleted = true;
  } catch (err) {
    if (isStripeMissing(err)) customerDeleted = true;
    else log.warn({ err, stripeCustomerId: input.stripeCustomerId }, 'could not delete the Stripe customer of a deleted customer');
  }
  return { attempted: true, customerDeleted, methodsDetached };
}
