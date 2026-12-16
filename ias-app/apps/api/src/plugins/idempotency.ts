/**
 * `Idempotency-Key` for money POSTs (cash/check payments, refunds, estimate
 * sends): a retried or double-submitted request with the same key gets the
 * first response back instead of running again.
 *
 * - Scope: the signed-in session + the route + the key. A key reused with a
 *   different request (other URL or body) answers 409; a key whose first
 *   request is still running answers 409 too (the apps retry after a moment).
 * - Memory: entries live 24 h and the store is capped (oldest dropped first).
 *   The store is per API instance until an `idempotency_keys` table exists
 *   (docs/SECURITY.md §12), which is fine for the single instance we run.
 * - Only responses below 500 are remembered (a 5xx may be retried for real).
 *
 * Usage in a route: `{ preHandler: [requireStaff(...), ...idempotent()], onSend: idempotentOnSend }`
 * — see `idempotentRoute()` below, which merges both into route options.
 */
import fp from 'fastify-plugin';
import type { FastifyReply, FastifyRequest, onSendAsyncHookHandler, preHandlerAsyncHookHandler } from 'fastify';
import { badRequest, conflict } from '../lib/errors';
import { sha256Hex } from '../lib/crypto';

export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const IDEMPOTENCY_REPLAYED_HEADER = 'idempotency-replayed';
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
/** A request still running after this long is treated as abandoned (the client may try again). */
export const IDEMPOTENCY_PENDING_MS = 60_000;
const MAX_ENTRIES = 5_000;
const MAX_BODY_BYTES = 256 * 1024;
const KEY_PATTERN = /^[\x21-\x7e]{1,128}$/;

export interface StoredResponse {
  statusCode: number;
  body: string;
  contentType: string | undefined;
  /** Hash of method + URL + body of the first request, to detect a key reused for something else. */
  fingerprint: string;
  expiresAt: number;
}

export type BeginResult = { kind: 'new' } | { kind: 'pending' } | { kind: 'mismatch' } | { kind: 'replay'; response: StoredResponse };

export class IdempotencyStore {
  private readonly done = new Map<string, StoredResponse>();
  private readonly pending = new Map<string, { fingerprint: string; startedAt: number }>();

  constructor(
    private readonly options: { ttlMs?: number; maxEntries?: number; pendingMs?: number; now?: () => number } = {},
  ) {}

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** Claims the key for this request, or says what to do instead. */
  begin(key: string, fingerprint: string): BeginResult {
    const now = this.now();
    const finished = this.done.get(key);
    if (finished) {
      if (finished.expiresAt > now) {
        if (finished.fingerprint !== fingerprint) return { kind: 'mismatch' };
        // Refresh recency (LRU) so a key in use is not the first one dropped.
        this.done.delete(key);
        this.done.set(key, finished);
        return { kind: 'replay', response: finished };
      }
      this.done.delete(key);
    }
    const running = this.pending.get(key);
    if (running && now - running.startedAt < (this.options.pendingMs ?? IDEMPOTENCY_PENDING_MS)) {
      return running.fingerprint === fingerprint ? { kind: 'pending' } : { kind: 'mismatch' };
    }
    this.pending.set(key, { fingerprint, startedAt: now });
    return { kind: 'new' };
  }

  complete(key: string, response: Omit<StoredResponse, 'expiresAt'>): void {
    this.pending.delete(key);
    this.done.set(key, { ...response, expiresAt: this.now() + (this.options.ttlMs ?? IDEMPOTENCY_TTL_MS) });
    const max = this.options.maxEntries ?? MAX_ENTRIES;
    while (this.done.size > max) {
      const oldest = this.done.keys().next().value;
      if (oldest === undefined) break;
      this.done.delete(oldest);
    }
  }

  abandon(key: string): void {
    this.pending.delete(key);
  }

  get size(): number {
    return this.done.size;
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    idempotency: IdempotencyStore;
  }
  interface FastifyRequest {
    /** Set by the idempotency preHandler while this request owns a key. */
    idempotencyClaim: { key: string } | null;
    idempotencyReplayed: boolean;
  }
}

export default fp(
  async (app) => {
    app.decorate('idempotency', new IdempotencyStore());
    app.decorateRequest('idempotencyClaim', null);
    app.decorateRequest('idempotencyReplayed', false);
  },
  { name: 'ias-idempotency' },
);

function fingerprintOf(request: FastifyRequest): string {
  const body = request.body === undefined ? '' : JSON.stringify(request.body);
  return sha256Hex(`${request.method} ${request.url}\n${body}`);
}

/** Runs after the auth guard: the key is scoped to the session, so it needs `request.auth`. */
export const idempotencyPreHandler: preHandlerAsyncHookHandler = async (request, reply) => {
  const raw = request.headers[IDEMPOTENCY_HEADER];
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (header === undefined) return;
  if (!KEY_PATTERN.test(header)) throw badRequest('Idempotency-Key must be 1 to 128 printable characters');
  const auth = request.auth;
  if (!auth) return;
  const key = `${auth.kind}:${auth.sessionId}|${request.method} ${request.routeOptions.url ?? request.url}|${header}`;
  const result = request.server.idempotency.begin(key, fingerprintOf(request));
  switch (result.kind) {
    case 'new':
      request.idempotencyClaim = { key };
      return;
    case 'pending':
      throw conflict('A request with this Idempotency-Key is still being processed. Please wait a moment.');
    case 'mismatch':
      throw conflict('This Idempotency-Key was already used for a different request');
    case 'replay': {
      request.idempotencyReplayed = true;
      reply.header(IDEMPOTENCY_REPLAYED_HEADER, 'true');
      if (result.response.contentType) reply.header('content-type', result.response.contentType);
      return reply.status(result.response.statusCode).send(result.response.body);
    }
  }
};

/** Remembers the response (below 500) for the key the preHandler claimed. */
export const idempotencyOnSend: onSendAsyncHookHandler = async (request, reply: FastifyReply, payload) => {
  const claim = request.idempotencyClaim;
  if (!claim || request.idempotencyReplayed) return payload;
  request.idempotencyClaim = null;
  const store = request.server.idempotency;
  const body = typeof payload === 'string' ? payload : Buffer.isBuffer(payload) ? payload.toString('utf8') : null;
  if (reply.statusCode >= 500 || body === null || Buffer.byteLength(body) > MAX_BODY_BYTES) {
    store.abandon(claim.key);
    return payload;
  }
  const contentType = reply.getHeader('content-type');
  store.complete(claim.key, {
    statusCode: reply.statusCode,
    body,
    contentType: typeof contentType === 'string' ? contentType : undefined,
    fingerprint: fingerprintOf(request),
  });
  return payload;
};

/**
 * Route options for an idempotent POST: `preHandler` guards first, then the
 * key check; `onSend` stores the answer.
 */
export function idempotentRoute<T extends { preHandler?: preHandlerAsyncHookHandler | preHandlerAsyncHookHandler[] }>(
  options: T,
): T & { preHandler: preHandlerAsyncHookHandler[]; onSend: onSendAsyncHookHandler } {
  const guards = options.preHandler === undefined ? [] : Array.isArray(options.preHandler) ? options.preHandler : [options.preHandler];
  return { ...options, preHandler: [...guards, idempotencyPreHandler], onSend: idempotencyOnSend };
}
