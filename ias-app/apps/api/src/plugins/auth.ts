/**
 * Resolves who is making each request and provides the route guards.
 *
 * Credentials: the web apps use an HttpOnly cookie; the iPhone/Android apps
 * send `Authorization: Bearer <token>`. Only sha256(token) is stored.
 *
 * CSRF: cookie-authenticated requests that change data must come from an
 * allowed Origin and carry the `X-Requested-With: ias-app` header (which
 * browsers only send cross-origin after a CORS preflight we control).
 */
import fp from 'fastify-plugin';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { can, type Permission, type StaffRole } from '@ias/shared';
import { portalUsers, sessions, staffUsers } from '../db/schema';
import { sha256Hex } from '../lib/crypto';
import { forbidden, mfaRequired, unauthorized } from '../lib/errors';

export const SESSION_COOKIE = 'ias_session';
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_HEADER_VALUE = 'ias-app';

/** How often lastSeenAt is refreshed (avoids a write per request). */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export interface StaffAuth {
  kind: 'staff';
  sessionId: string;
  mfaPending: boolean;
  staff: { id: string; role: StaffRole; name: string; email: string };
}

export interface PortalAuth {
  kind: 'portal';
  sessionId: string;
  portalUser: { id: string; customerId: string | null; name: string; canApprove: boolean; status: string };
}

export type RequestAuth = StaffAuth | PortalAuth;

declare module 'fastify' {
  interface FastifyRequest {
    auth: RequestAuth | null;
    /** How the credential arrived; CSRF checks apply to cookies only. */
    authVia: 'cookie' | 'bearer' | null;
  }
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * Session lifetimes (see docs/SECURITY.md). `absoluteMs` is fixed when the
 * session is created (sessions.expiresAt); `idleMs` ends a session that hasn't
 * been used for that long. Native = the iPhone/Android apps (token kept in the
 * device's secure storage); web = HttpOnly cookie in a browser.
 */
export const SESSION_LIFETIMES = {
  staff: {
    web: { absoluteMs: 7 * DAY, idleMs: 12 * HOUR },
    native: { absoluteMs: 30 * DAY, idleMs: 7 * DAY },
  },
  portal: {
    web: { absoluteMs: 30 * DAY, idleMs: 14 * DAY },
    native: { absoluteMs: 180 * DAY, idleMs: 60 * DAY },
  },
} as const;

/** A staff session waiting for two-step verification lives this long (absolute and idle). */
export const MFA_PENDING_SESSION_MS = 15 * 60 * 1000;

/** Idle timeouts of web sessions by subject (kept for compatibility; see SESSION_LIFETIMES). */
export const IDLE_TIMEOUT_MS = {
  staff: SESSION_LIFETIMES.staff.web.idleMs,
  portal: SESSION_LIFETIMES.portal.web.idleMs,
} as const;

export function isNativePlatform(platform: string | null | undefined): boolean {
  return platform === 'ios' || platform === 'android';
}

/** Lifetime rules for a session of this subject created from this platform. */
export function sessionLifetime(
  subjectType: 'staff' | 'portal',
  platform: string | null | undefined,
): { absoluteMs: number; idleMs: number } {
  return SESSION_LIFETIMES[subjectType][isNativePlatform(platform) ? 'native' : 'web'];
}

function idleTimeoutOf(session: { subjectType: 'staff' | 'portal'; platform: string | null; mfaPending: boolean }): number {
  if (session.mfaPending) return MFA_PENDING_SESSION_MS;
  return sessionLifetime(session.subjectType, session.platform).idleMs;
}

function readToken(request: FastifyRequest): { token: string; via: 'cookie' | 'bearer' } | null {
  const header = request.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    if (token.length >= 32 && token.length <= 128) return { token, via: 'bearer' };
    return null;
  }
  const cookie = request.cookies?.[SESSION_COOKIE];
  if (cookie && cookie.length >= 32 && cookie.length <= 128) return { token: cookie, via: 'cookie' };
  return null;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export default fp(
  async (app) => {
    app.decorateRequest('auth', null);
    app.decorateRequest('authVia', null);

    app.addHook('onRequest', async (request) => {
      const found = readToken(request);
      if (!found) return;

      // CSRF defence for cookie sessions on state-changing requests.
      if (found.via === 'cookie' && !SAFE_METHODS.has(request.method)) {
        const origin = request.headers.origin;
        const allowed = app.deps.config.CORS_ORIGINS;
        if (request.headers[CSRF_HEADER] !== CSRF_HEADER_VALUE || (origin !== undefined && !allowed.includes(origin))) {
          throw forbidden('Request blocked by CSRF protection');
        }
      }

      const { db } = app.deps;
      const now = new Date();
      const [session] = await db
        .select()
        .from(sessions)
        .where(
          and(eq(sessions.tokenHash, sha256Hex(found.token)), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)),
        )
        .limit(1);
      if (!session) return;
      if (now.getTime() - session.lastSeenAt.getTime() > idleTimeoutOf(session)) return;

      if (session.subjectType === 'staff') {
        const [staff] = await db.select().from(staffUsers).where(eq(staffUsers.id, session.subjectId)).limit(1);
        if (!staff || !staff.active) return;
        request.auth = {
          kind: 'staff',
          sessionId: session.id,
          mfaPending: session.mfaPending,
          staff: { id: staff.id, role: staff.role, name: staff.name, email: staff.email },
        };
      } else {
        const [user] = await db.select().from(portalUsers).where(eq(portalUsers.id, session.subjectId)).limit(1);
        if (!user || user.deletedAt || user.status === 'disabled' || user.status === 'rejected' || user.status === 'deleted')
          return;
        request.auth = {
          kind: 'portal',
          sessionId: session.id,
          portalUser: {
            id: user.id,
            customerId: user.customerId,
            name: user.name,
            canApprove: user.canApprove,
            status: user.status,
          },
        };
      }
      request.authVia = found.via;

      if (now.getTime() - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
        await db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, session.id));
      }
    });
  },
  { name: 'ias-auth', dependencies: ['@fastify/cookie'] },
);

/**
 * Route guard for the team app. Requires a fully signed-in staff member
 * (two-step verification done) holding every listed permission.
 * Technician scoping ("only their own jobs") is checked inside each route.
 */
export function requireStaff(...permissions: Permission[]): preHandlerAsyncHookHandler {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    const auth = request.auth;
    if (!auth || auth.kind !== 'staff') throw unauthorized();
    if (auth.mfaPending) throw mfaRequired();
    for (const permission of permissions) {
      if (!can(auth.staff.role, permission)) throw forbidden();
    }
  };
}

/** Route guard for the client app: an approved portal user linked to a customer. */
export function requirePortal(): preHandlerAsyncHookHandler {
  return async (request: FastifyRequest) => {
    const auth = request.auth;
    if (!auth || auth.kind !== 'portal') throw unauthorized();
    if (auth.portalUser.status !== 'active' || !auth.portalUser.customerId) {
      throw forbidden('Your account is waiting for approval from our office');
    }
  };
}

/** The signed-in staff member (use after requireStaff). */
export function staffOf(request: FastifyRequest): StaffAuth['staff'] {
  if (request.auth?.kind !== 'staff') throw unauthorized();
  return request.auth.staff;
}

/** The signed-in customer (use after requirePortal). customerId is always set. */
export function portalOf(request: FastifyRequest): PortalAuth['portalUser'] & { customerId: string } {
  const auth = request.auth;
  if (auth?.kind !== 'portal' || !auth.portalUser.customerId) throw unauthorized();
  return auth.portalUser as PortalAuth['portalUser'] & { customerId: string };
}

/**
 * Only people authorized to approve work for the customer (`canApprove`) may
 * sign or commit the account: estimates, membership agreements, autopay
 * authorization. Use after requirePortal.
 */
export function assertPortalApprover(request: FastifyRequest): void {
  if (!portalOf(request).canApprove) {
    throw forbidden('Only people authorized to approve work for this account can do this');
  }
}

/** True when the staff member may see costs and margins (owner only). */
export function canSeeCosts(request: FastifyRequest): boolean {
  return request.auth?.kind === 'staff' && can(request.auth.staff.role, 'costs.view');
}
