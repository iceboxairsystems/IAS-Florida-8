/**
 * Rate-limit keys and per-route limits for expensive endpoints.
 *
 * Counters live in memory per API instance (@fastify/rate-limit's local
 * store). With several instances behind a load balancer each one counts
 * separately; see docs/SECURITY.md ("Review findings").
 */
import type { FastifyRequest } from 'fastify';

/**
 * Bucket of a request: the signed-in session when its credential is valid,
 * else the client IP. The auth plugin's root onRequest hook runs before the
 * route-level rate-limit hook, so `request.auth` is already resolved here.
 * (Keying on the raw Authorization header would let anyone dodge the limit
 * by sending made-up tokens.)
 */
export function rateLimitKey(request: FastifyRequest): string {
  return request.auth ? `${request.auth.kind}:${request.auth.sessionId}` : `ip:${request.ip}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Limits for endpoints that cost real CPU, memory or third-party calls. */
export const ROUTE_LIMITS = {
  /** PDF rendering (estimates, invoices). */
  pdf: { max: 30, timeWindow: MINUTE },
  /** Photo uploads (each request up to 10 photos, decoded and re-encoded). */
  photoUpload: { max: 20, timeWindow: MINUTE },
  /** CSV exports (whole tables). */
  export: { max: 10, timeWindow: MINUTE },
  /** CSV imports (large bodies, many writes). */
  import: { max: 10, timeWindow: MINUTE },
  /** Stripe SetupIntents (a card-testing target): per signed-in customer. */
  setupIntent: { max: 10, timeWindow: HOUR },
  /** Stripe PaymentIntents from the client app. */
  paymentIntent: { max: 30, timeWindow: HOUR },
  /** Addresses added from the client app. */
  portalPropertyCreate: { max: 20, timeWindow: HOUR },
  /** QR sticker lookups from the client app (a person scans a few; guessing codes is pointless and slow). */
  portalQrLookup: { max: 30, timeWindow: MINUTE },
} as const;

export type RouteLimitName = keyof typeof ROUTE_LIMITS;

/** Route `config` for one of the limits above (separate counter per route). */
export function routeRateLimit(name: RouteLimitName) {
  const rule = ROUTE_LIMITS[name];
  return { rateLimit: { max: rule.max, timeWindow: rule.timeWindow, keyGenerator: rateLimitKey } };
}
