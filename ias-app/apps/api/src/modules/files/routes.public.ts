/**
 * GET /files/:token  public (no session): one photo or PDF behind a
 * short-lived signed token issued by the `*-url` routes (see service.ts).
 *
 * The token is a credential, so this route's request lines are not logged at
 * info level (logLevel 'warn'); tokens live at most five minutes anyway.
 * A wildcard, not `:token`: the router caps named parameters at 100 characters.
 */
import type { FastifyPluginAsync } from 'fastify';
import { fileTokenParams } from '@ias/shared';
import { notFound } from '../../lib/errors';
import { ROUTE_LIMITS } from '../../lib/rate-limit';
import { fileRateLimitKey, serveFileToken } from './service';

/** Photos per session per minute (a gallery loads many thumbnails at once). */
const IMAGES_PER_MINUTE = 600;
/** Requests per IP per minute with an invalid or expired token. */
const INVALID_PER_MINUTE = 120;

export const filesPublicRoutes: FastifyPluginAsync = async (app) => {
  const { db, config, storage } = app.deps;

  app.get(
    '/files/*',
    {
      logLevel: 'warn',
      config: {
        rateLimit: {
          timeWindow: 60_000,
          keyGenerator: (request) => fileRateLimitKey(config.APP_HMAC_KEY, request),
          max: (_request, key) =>
            key.startsWith('file-pdf:') ? ROUTE_LIMITS.pdf.max : key.startsWith('file-img:') ? IMAGES_PER_MINUTE : INVALID_PER_MINUTE,
        },
      },
    },
    async (request, reply) => {
      const parsed = fileTokenParams.safeParse({ token: (request.params as Record<string, unknown>)['*'] });
      if (!parsed.success) throw notFound('File');
      return serveFileToken({ db, config, storage }, reply, parsed.data.token);
    },
  );
};
