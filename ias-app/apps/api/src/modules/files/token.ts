/**
 * File tokens: short-lived, HMAC-signed capabilities for ONE file and ONE
 * signed-in person, used in `/api/v1/files/<token>` links (see files/service.ts).
 *
 * Format: base64url(JSON payload) "." base64url(HMAC-SHA256(APP_HMAC_KEY,
 * "ias.files.v1." + payload)). The payload is not secret (ids only) but can't
 * be changed without the key. It names:
 *   - the resource: kind (attachment, estimate PDF, invoice PDF), id and
 *     variant (photo size or PDF language);
 *   - the subject: staff or portal user id and the session that asked for the
 *     link (signing out, or the session ending, kills the link too);
 *   - the expiry (at most FILE_URL_TTL_SECONDS ahead).
 */
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { FILE_URL_TTL_SECONDS, idSchema, type Language } from '@ias/shared';
import { safeEqual } from '../../lib/crypto';

export type FileResource =
  | { kind: 'attachment'; id: string; size: 'thumb' | 'full' }
  | { kind: 'estimate_pdf'; id: string; lang: Language | null }
  | { kind: 'invoice_pdf'; id: string; lang: Language | null };

export interface FileSubject {
  type: 'staff' | 'portal';
  /** staff_users.id or portal_users.id */
  id: string;
  sessionId: string;
}

export interface FileGrant {
  resource: FileResource;
  subject: FileSubject;
  expiresAt: Date;
}

const DOMAIN = 'ias.files.v1.';
const MAX_TOKEN_LENGTH = 1024;
/** Clock skew tolerated between API instances when checking that an expiry is plausible. */
const SKEW_SECONDS = 60;

const KIND_CODES = { attachment: 'a', estimate_pdf: 'e', invoice_pdf: 'i' } as const;

const payloadSchema = z.strictObject({
  v: z.literal(1),
  k: z.enum(['a', 'e', 'i']),
  r: idSchema,
  /** Variant: photo size, or PDF language. */
  o: z.enum(['thumb', 'full', 'en', 'es']).optional(),
  t: z.enum(['s', 'p']),
  s: idSchema,
  x: idSchema,
  /** Expiry, Unix seconds. */
  e: z.number().int().positive(),
});
type Payload = z.infer<typeof payloadSchema>;

function mac(keyBase64: string, payload: string): string {
  return createHmac('sha256', Buffer.from(keyBase64, 'base64')).update(DOMAIN + payload).digest('base64url');
}

export function signFileToken(
  keyBase64: string,
  resource: FileResource,
  subject: FileSubject,
  now = new Date(),
  ttlSeconds = FILE_URL_TTL_SECONDS,
): { token: string; expiresAt: Date } {
  const exp = Math.floor(now.getTime() / 1000) + Math.min(ttlSeconds, FILE_URL_TTL_SECONDS);
  const variant = resource.kind === 'attachment' ? resource.size : (resource.lang ?? undefined);
  const body: Payload = {
    v: 1,
    k: KIND_CODES[resource.kind],
    r: resource.id,
    ...(variant ? { o: variant } : {}),
    t: subject.type === 'staff' ? 's' : 'p',
    s: subject.id,
    x: subject.sessionId,
    e: exp,
  };
  const payload = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  return { token: `${payload}.${mac(keyBase64, payload)}`, expiresAt: new Date(exp * 1000) };
}

export type VerifyResult = { ok: true; grant: FileGrant } | { ok: false; reason: 'invalid' | 'expired' };

/** Checks the signature first (constant time), then the payload and the expiry. */
export function verifyFileToken(keyBase64: string, token: string, now = new Date()): VerifyResult {
  if (token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: 'invalid' };
  const parts = token.split('.');
  if (parts.length !== 2) return { ok: false, reason: 'invalid' };
  const [payload = '', signature = ''] = parts;
  if (!/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]+$/.test(signature)) return { ok: false, reason: 'invalid' };
  if (!safeEqual(signature, mac(keyBase64, payload))) return { ok: false, reason: 'invalid' };

  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  const parsed = payloadSchema.safeParse(decoded);
  if (!parsed.success) return { ok: false, reason: 'invalid' };
  const p = parsed.data;

  const nowSeconds = Math.floor(now.getTime() / 1000);
  // Never issued by us: further ahead than the longest lifetime.
  if (p.e > nowSeconds + FILE_URL_TTL_SECONDS + SKEW_SECONDS) return { ok: false, reason: 'invalid' };
  if (p.e <= nowSeconds) return { ok: false, reason: 'expired' };

  let resource: FileResource;
  if (p.k === 'a') {
    if (p.o !== 'thumb' && p.o !== 'full') return { ok: false, reason: 'invalid' };
    resource = { kind: 'attachment', id: p.r, size: p.o };
  } else {
    if (p.o !== undefined && p.o !== 'en' && p.o !== 'es') return { ok: false, reason: 'invalid' };
    resource = { kind: p.k === 'e' ? 'estimate_pdf' : 'invoice_pdf', id: p.r, lang: p.o ?? null };
  }
  return {
    ok: true,
    grant: {
      resource,
      subject: { type: p.t === 's' ? 'staff' : 'portal', id: p.s, sessionId: p.x },
      expiresAt: new Date(p.e * 1000),
    },
  };
}
