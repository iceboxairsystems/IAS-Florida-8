/**
 * Stripe client factory.
 *
 * - One client per secret key, pinned to the API version the code was written
 *   against (changing it changes payload shapes: test before bumping).
 * - When STRIPE_SECRET_KEY is missing, every payment endpoint answers 503
 *   `service_unavailable` with a friendly message instead of crashing.
 * - Tests call `setStripeForTests(fake)` so no request ever reaches Stripe.
 *
 * Card and bank numbers never touch our servers: the apps collect them with
 * Stripe's Payment Element and we only store Stripe ids plus brand/last4.
 */
import Stripe from 'stripe';
import type { AppConfig } from '../config';
import { AppError, badRequest, paymentFailed, serviceUnavailable } from './errors';

/** Pinned Stripe API version (matches the installed `stripe` package typings). */
export const STRIPE_API_VERSION = '2025-10-29.clover' as const;

export const PAYMENTS_UNAVAILABLE_MESSAGE =
  'Online payments are not available right now. Please try again later or contact our office.';

let testClient: Stripe | null = null;
const clients = new Map<string, Stripe>();

/** Test seam: every getStripe() call returns `fake` (when a secret key is configured). Pass null to restore. */
export function setStripeForTests(fake: Stripe | null): void {
  testClient = fake;
}

export function isStripeConfigured(config: AppConfig): boolean {
  return Boolean(config.STRIPE_SECRET_KEY);
}

/** The Stripe client, or a 503 AppError when Stripe isn't configured. */
export function getStripe(config: AppConfig): Stripe {
  const key = config.STRIPE_SECRET_KEY;
  if (!key) throw serviceUnavailable(PAYMENTS_UNAVAILABLE_MESSAGE);
  if (testClient) return testClient;
  let client = clients.get(key);
  if (!client) {
    client = new Stripe(key, {
      apiVersion: STRIPE_API_VERSION,
      maxNetworkRetries: 2,
      timeout: 20_000,
      telemetry: false,
      appInfo: { name: 'ias-api' },
    });
    clients.set(key, client);
  }
  return client;
}

/** Publishable key the apps need to confirm payments with Stripe.js. */
export function getPublishableKey(config: AppConfig): string {
  if (!config.STRIPE_SECRET_KEY || !config.STRIPE_PUBLISHABLE_KEY)
    throw serviceUnavailable(PAYMENTS_UNAVAILABLE_MESSAGE);
  return config.STRIPE_PUBLISHABLE_KEY;
}

export function getWebhookSecret(config: AppConfig): string {
  if (!config.STRIPE_WEBHOOK_SECRET) throw serviceUnavailable('Stripe webhooks are not configured');
  return config.STRIPE_WEBHOOK_SECRET;
}

/**
 * Verifies the `Stripe-Signature` header against the raw request body and
 * returns the event. Throws a 400 when the signature is missing or wrong.
 */
export function constructWebhookEvent(
  rawBody: Buffer,
  signature: string | undefined,
  secret: string,
): Stripe.Event {
  if (!signature) throw badRequest('Missing Stripe signature');
  try {
    return Stripe.webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    throw badRequest('Invalid Stripe signature');
  }
}

export function isStripeError(error: unknown): error is Stripe.errors.StripeError {
  return error instanceof Stripe.errors.StripeError;
}

/** True for "No such ..." errors (object deleted or never existed in this Stripe account). */
export function isStripeMissing(error: unknown): boolean {
  return isStripeError(error) && error.code === 'resource_missing';
}

/** Card declines and similar: the message from Stripe is written for customers. */
export function isStripeCardError(error: unknown): error is Stripe.errors.StripeCardError {
  return error instanceof Stripe.errors.StripeCardError;
}

/** Network problems, Stripe outages and rate limits: worth retrying later with the same idempotency key. */
export function isStripeTransientError(error: unknown): boolean {
  return (
    error instanceof Stripe.errors.StripeConnectionError ||
    error instanceof Stripe.errors.StripeAPIError ||
    error instanceof Stripe.errors.StripeRateLimitError
  );
}

/**
 * Turns a Stripe SDK error into an error that is safe to show to the user.
 * Unknown errors are returned unchanged (they become a generic 500 and are logged).
 */
export function toFriendlyStripeError(
  error: unknown,
  fallback = 'The payment could not be processed',
): unknown {
  if (error instanceof AppError) return error;
  if (isStripeCardError(error)) return paymentFailed(error.message || fallback);
  if (isStripeTransientError(error))
    return serviceUnavailable(
      'Our payment provider is not responding. Please try again in a moment.',
    );
  if (
    error instanceof Stripe.errors.StripeAuthenticationError ||
    error instanceof Stripe.errors.StripePermissionError
  ) {
    return serviceUnavailable(PAYMENTS_UNAVAILABLE_MESSAGE);
  }
  if (isStripeError(error)) return badRequest(fallback);
  return error;
}

export { Stripe };
