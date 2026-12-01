/**
 * Creating, delivering and revoking sessions.
 *
 * A session token is 256 random bits; only sha256(token) is stored. Web
 * clients receive it as the HttpOnly `ias_session` cookie and never see it;
 * native apps (X-Client-Platform: ios|android, no web Origin) receive it in the
 * JSON body and send it back as a Bearer token.
 */
import { and, eq, isNull, ne } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { NATIVE_APP_ORIGINS, type ClientPlatform } from '@ias/shared';
import type { AppConfig } from '../../config';
import type { DbOrTx } from '../../db/client';
import { sessions } from '../../db/schema';
import { randomToken, sha256Hex } from '../../lib/crypto';
import { MFA_PENDING_SESSION_MS, SESSION_COOKIE, sessionLifetime } from '../../plugins/auth';

export type SubjectType = 'staff' | 'portal';

export interface IssuedSession {
  id: string;
  token: string;
  expiresAt: Date;
  platform: ClientPlatform;
}

const COOKIE_PATH = '/api';

/**
 * Which kind of client is calling. A browser page can't obtain a bearer token
 * by claiming to be the native app: the header only counts when the request
 * has no Origin or comes from the Capacitor app's own origin.
 */
export function clientPlatform(request: FastifyRequest): ClientPlatform {
  const raw = request.headers['x-client-platform'];
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase();
  if (value !== 'ios' && value !== 'android') return 'web';
  const origin = request.headers.origin;
  if (origin !== undefined && !NATIVE_APP_ORIGINS.includes(origin)) return 'web';
  return value;
}

export async function createSession(
  db: DbOrTx,
  request: FastifyRequest,
  input: { subjectType: SubjectType; subjectId: string; mfaPending?: boolean },
): Promise<IssuedSession> {
  const platform = clientPlatform(request);
  const token = randomToken(32);
  const lifetimeMs = input.mfaPending
    ? MFA_PENDING_SESSION_MS
    : sessionLifetime(input.subjectType, platform).absoluteMs;
  const expiresAt = new Date(Date.now() + lifetimeMs);
  const userAgent = request.headers['user-agent'];
  const [row] = await db
    .insert(sessions)
    .values({
      tokenHash: sha256Hex(token),
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      mfaPending: input.mfaPending ?? false,
      expiresAt,
      ip: request.ip,
      userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 300) : null,
      platform,
    })
    .returning({ id: sessions.id });
  return { id: row!.id, token, expiresAt, platform };
}

/**
 * Hands the session to the client: cookie for web, token in the body for
 * native. Returns the fields to merge into the JSON response.
 */
export function deliverSession(
  reply: FastifyReply,
  config: AppConfig,
  session: IssuedSession,
): { expiresAt: string; token?: string } {
  if (session.platform === 'web') {
    reply.setCookie(SESSION_COOKIE, session.token, {
      httpOnly: true,
      secure: config.COOKIE_SECURE,
      sameSite: 'lax',
      path: COOKIE_PATH,
      expires: session.expiresAt,
    });
    return { expiresAt: session.expiresAt.toISOString() };
  }
  return { expiresAt: session.expiresAt.toISOString(), token: session.token };
}

export function clearSessionCookie(reply: FastifyReply, config: AppConfig): void {
  reply.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: 'lax',
    path: COOKIE_PATH,
  });
}

export async function revokeSession(db: DbOrTx, sessionId: string): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
}

/** Signs a person out everywhere (optionally keeping the current session). Returns how many were revoked. */
export async function revokeAllSessions(
  db: DbOrTx,
  subjectType: SubjectType,
  subjectId: string,
  options: { exceptSessionId?: string } = {},
): Promise<number> {
  const conditions = [
    eq(sessions.subjectType, subjectType),
    eq(sessions.subjectId, subjectId),
    isNull(sessions.revokedAt),
  ];
  if (options.exceptSessionId) conditions.push(ne(sessions.id, options.exceptSessionId));
  const rows = await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(...conditions))
    .returning({ id: sessions.id });
  return rows.length;
}

/**
 * Replaces the current session with a new one (new token, old one revoked).
 * Used whenever the privilege level changes, e.g. after two-step verification.
 */
export async function rotateSession(
  db: DbOrTx,
  request: FastifyRequest,
  input: {
    currentSessionId: string;
    subjectType: SubjectType;
    subjectId: string;
    mfaPending?: boolean;
  },
): Promise<IssuedSession> {
  await revokeSession(db, input.currentSessionId);
  return createSession(db, request, {
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    mfaPending: input.mfaPending ?? false,
  });
}
