/**
 * Keeps credentials that travel in URLs out of the API log.
 *
 * Signed file links (`/files/<token>`), QR sticker codes (`/qr/<code>`) and
 * push-device tokens (`/push-devices/<token>`) are capabilities: whoever reads
 * them in a log can use them. The request serializer below replaces those
 * path segments, any other token-looking segment (24+ characters of a single
 * base64url/hex-style word that is not a UUID) and the values of query
 * parameters named like secrets, before pino writes the "incoming request"
 * line. Record ids (UUIDs), route names and numbers stay readable.
 */
import type { FastifyRequest } from 'fastify';

export const REDACTED = '[redacted]';

/** Path segments whose *next* segment is a credential. */
const SECRET_AFTER = new Set(['files', 'qr', 'push-devices']);
/** Query parameters whose values are credentials. */
const SECRET_QUERY = /^(token|code|key|secret|signature|password|otp)$/i;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** One word of URL-safe token characters, long enough to be a token rather than a slug. */
const TOKEN_LIKE = /^[A-Za-z0-9._~-]{24,}$/;

export function redactUrl(url: string): string {
  const queryAt = url.indexOf('?');
  const path = queryAt >= 0 ? url.slice(0, queryAt) : url;
  const query = queryAt >= 0 ? url.slice(queryAt + 1) : null;

  const segments = path.split('/');
  let afterSecretKeyword = false;
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]!;
    if (segment === '') continue;
    if (afterSecretKeyword) {
      segments[i] = REDACTED;
      afterSecretKeyword = false;
      continue;
    }
    if (SECRET_AFTER.has(segment)) {
      afterSecretKeyword = true;
      continue;
    }
    if (TOKEN_LIKE.test(segment) && !UUID.test(segment)) segments[i] = REDACTED;
  }
  let out = segments.join('/');

  if (query !== null) {
    const parts = query.split('&').map((pair) => {
      const eq = pair.indexOf('=');
      const name = eq >= 0 ? pair.slice(0, eq) : pair;
      if (eq >= 0 && SECRET_QUERY.test(decodeSafe(name))) return `${name}=${REDACTED}`;
      return pair;
    });
    out += `?${parts.join('&')}`;
  }
  return out;
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** pino `req` serializer: what Fastify logs by default, with the URL redacted. */
export function requestSerializer(request: FastifyRequest): Record<string, unknown> {
  const raw = request as Partial<FastifyRequest> & { socket?: { remotePort?: number } };
  return {
    method: raw.method,
    url: typeof raw.url === 'string' ? redactUrl(raw.url) : raw.url,
    host: raw.hostname,
    remoteAddress: raw.ip,
    remotePort: raw.socket?.remotePort,
  };
}
