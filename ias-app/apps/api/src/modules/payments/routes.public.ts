/**
 * Stripe webhook endpoint: POST /api/v1/webhooks/stripe
 *
 * The raw body is needed to verify Stripe's signature, so this encapsulated
 * plugin replaces the JSON parser with one that keeps the Buffer. Other
 * routes are not affected.
 */
import type { FastifyPluginAsync } from 'fastify';
import { constructWebhookEvent, getStripe, getWebhookSecret } from '../../lib/stripe';
import { processStripeEvent } from './webhooks';

const WEBHOOK_BODY_LIMIT = 2 * 1024 * 1024;

export const paymentsPublicRoutes: FastifyPluginAsync = async (app) => {
  await app.register(async (scope) => {
    scope.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer', bodyLimit: WEBHOOK_BODY_LIMIT },
      (_request, body, done) => done(null, body),
    );

    scope.post(
      '/webhooks/stripe',
      { config: { rateLimit: false }, bodyLimit: WEBHOOK_BODY_LIMIT },
      async (request) => {
        const secret = getWebhookSecret(app.deps.config);
        const stripe = getStripe(app.deps.config);
        const header = request.headers['stripe-signature'];
        const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
        const event = constructWebhookEvent(
          raw,
          typeof header === 'string' ? header : undefined,
          secret,
        );
        const outcome = await processStripeEvent(app.deps, stripe, event);
        return { received: true, outcome };
      },
    );
  });
};
