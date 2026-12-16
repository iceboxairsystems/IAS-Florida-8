import Fastify, { type FastifyError, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { API_PREFIX, type ApiErrorBody } from '@ias/shared';
import type { AppConfig } from './config';
import type { Database } from './db/client';
import { AppError } from './lib/errors';
import { localizeErrorPayload, reportOnce, requestLanguage } from './lib/i18n';
import { requestSerializer } from './lib/log-redaction';
import { rateLimitKey } from './lib/rate-limit';
import { createStorage, type Storage } from './lib/storage';
import authPlugin from './plugins/auth';
import demoGatePlugin from './plugins/demo-gate';
import demoStaticPlugin from './plugins/demo-static';
import idempotencyPlugin from './plugins/idempotency';
import { modules } from './modules';
import { setMfaEnforced } from './modules/auth/dto';

export interface BuildAppOptions {
  config: AppConfig;
  db: Database;
  storage?: Storage;
  logger?: FastifyServerOptions['logger'];
  /** Tests: write the standard logger (redaction included) to this stream instead of stdout. */
  logStream?: NodeJS.WritableStream;
}

/** The production logger settings: level, redaction of credentials in headers, bodies and URLs. */
export function loggerOptions(config: Pick<AppConfig, 'LOG_LEVEL'>, stream?: NodeJS.WritableStream) {
  return {
    level: config.LOG_LEVEL,
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]', '*.password', '*.code', '*.token'],
      censor: '[redacted]',
    },
    // Tokens that travel in URLs (file links, QR codes, push-device tokens) never reach the log (lib/log-redaction.ts).
    serializers: { req: requestSerializer },
    ...(stream ? { stream } : {}),
  };
}

/** Postgres error codes we translate into friendly API errors. */
const PG_ERRORS: Record<string, { status: number; code: ApiErrorBody['error']['code']; message: string }> = {
  '23505': { status: 409, code: 'conflict', message: 'This already exists' },
  '23503': { status: 409, code: 'conflict', message: 'This is still linked to other records' },
  '23514': { status: 400, code: 'bad_request', message: 'A value is out of range' },
  '42501': { status: 409, code: 'conflict', message: 'This record is locked and cannot be changed' },
};

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { config, db } = options;
  // Role-based two-step verification is a process-wide policy (false only in the local demo).
  setMfaEnforced(config.MFA_ENFORCED);
  const app = Fastify({
    logger: options.logStream ? loggerOptions(config, options.logStream) : (options.logger ?? loggerOptions(config)),
    // Hop count of trusted proxies in front of the API (proxy-addr accepts a number).
    trustProxy: (config.TRUST_PROXY > 0 ? config.TRUST_PROXY : false) as boolean,
    bodyLimit: 1024 * 1024,
    genReqId: () => crypto.randomUUID(),
    requestIdHeader: false,
    ajv: { customOptions: { removeAdditional: false } },
  });

  app.decorate('deps', { config, db, log: app.log, storage: options.storage ?? createStorage(config, { db }) });

  await app.register(helmet, {
    // The API only serves JSON and files; a strict CSP costs nothing.
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-site' },
    hsts: config.NODE_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
  });
  await app.register(cors, {
    origin: (origin, cb) => {
      // Requests without Origin (native apps, curl, server-to-server) are allowed; credentials still apply.
      if (!origin || config.CORS_ORIGINS.includes(origin)) cb(null, true);
      else cb(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Client-Platform', 'Idempotency-Key'],
    maxAge: 600,
  });
  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    max: 300,
    timeWindow: '1 minute',
    // Per signed-in session when the credential is valid, else per IP (see lib/rate-limit.ts).
    keyGenerator: rateLimitKey,
    // No errorResponseBuilder: the plugin *throws* whatever the builder returns, and only an Error
    // carries a status code through Fastify (a plain object is serialized as HTTP 200 with the 429
    // inside, which the apps then read as data). The default builder throws an Error with
    // statusCode 429 (403 when banned); setErrorHandler below turns it into the app's
    // { error: { code: 'rate_limited' } } body, and the Retry-After header set before the throw stays.
  });
  await app.register(multipart, {
    limits: { fileSize: 15 * 1024 * 1024, files: 10, fields: 20, fieldSize: 64 * 1024 },
  });
  // Private hosted demo only (IAS_PREVIEW): the access gate runs before any session or route work.
  await app.register(demoGatePlugin);
  await app.register(authPlugin);
  await app.register(idempotencyPlugin);

  // Every error body ({ error: { code, message, fields } }) leaves in the caller's language
  // (Accept-Language: es → Spanish, see lib/i18n.ts). As a hook it also covers the 404 handler,
  // the rate limiter and route-level error handlers (schedule conflicts). Codes never change.
  const warnUntranslated =
    config.NODE_ENV === 'production'
      ? undefined
      : reportOnce((message) => app.log.warn({ untranslated: message }, 'error message has no Spanish translation'));
  app.addHook('preSerialization', async (request, reply, payload) =>
    reply.statusCode >= 400 ? localizeErrorPayload(payload, requestLanguage(request), warnUntranslated) : payload,
  );

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const send = (status: number, body: ApiErrorBody) => {
      body.error.requestId = request.id;
      return reply.status(status).send(body);
    };
    if (error instanceof AppError) {
      return send(error.statusCode, {
        error: { code: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}) },
      });
    }
    const pgCode = (error as { code?: string }).code;
    if (pgCode && PG_ERRORS[pgCode]) {
      const mapped = PG_ERRORS[pgCode];
      request.log.warn({ err: error }, 'database constraint');
      return send(mapped.status, { error: { code: mapped.code, message: mapped.message } });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 429) {
      return send(429, { error: { code: 'rate_limited', message: 'Too many requests. Please wait a moment and try again.' } });
    }
    if (error.validation) {
      return send(400, { error: { code: 'validation_failed', message: 'Some fields are not valid' } });
    }
    if (status && status >= 400 && status < 500) {
      // Fastify's own client errors (bad JSON, payload too large, unsupported media type...) have
      // messages written for API callers. Other libraries' errors with a 4xx status (e.g. a Stripe
      // SDK error) may carry internal details: answer with a generic message and log them.
      const fastifyCode = typeof error.code === 'string' && error.code.startsWith('FST_');
      if (!fastifyCode) request.log.warn({ err: error }, 'client error from a dependency');
      return send(status, {
        error: { code: 'bad_request', message: fastifyCode ? error.message : 'The request could not be processed' },
      });
    }
    request.log.error({ err: error }, 'unhandled error');
    return send(500, { error: { code: 'internal', message: 'Something went wrong on our side. Please try again.' } });
  });

  app.setNotFoundHandler((request, reply) =>
    reply.status(404).send({ error: { code: 'not_found', message: 'Not found', requestId: request.id } }),
  );

  app.get('/health', async () => ({ ok: true }));

  await app.register(
    async (api) => {
      for (const mod of modules) {
        if (mod.public) await api.register(mod.public);
      }
      await api.register(
        async (team) => {
          for (const mod of modules) if (mod.team) await team.register(mod.team);
        },
        { prefix: '/team' },
      );
      await api.register(
        async (portal) => {
          for (const mod of modules) if (mod.portal) await portal.register(mod.portal);
        },
        { prefix: '/portal' },
      );
    },
    { prefix: API_PREFIX },
  );
  // Private hosted demo only (DEMO_SERVE_APP): one web app's build at "/" on this same origin.
  await app.register(demoStaticPlugin);

  return app;
}
