/**
 * Guards for the auth endpoints themselves (the rest of the API uses
 * requireStaff / requirePortal from plugins/auth).
 */
import type { FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { forbidden, mfaRequired, unauthorized } from '../../lib/errors';
import {
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  type PortalAuth,
  type StaffAuth,
} from '../../plugins/auth';

/**
 * Every state-changing auth request must come from our apps: the
 * `X-Requested-With: ias-app` header (a cross-site form or image can't set it
 * without a CORS preflight we refuse) and, when the browser sends an Origin,
 * an allowed one. This blocks login CSRF even when no session cookie exists
 * yet; the auth plugin applies the same rule to every cookie request.
 */
export const requireAppRequest: preHandlerAsyncHookHandler = async (request) => {
  if (request.headers[CSRF_HEADER] !== CSRF_HEADER_VALUE)
    throw forbidden('Request blocked by CSRF protection');
  const origin = request.headers.origin;
  if (origin !== undefined && !request.server.deps.config.CORS_ORIGINS.includes(origin)) {
    throw forbidden('Request blocked by CSRF protection');
  }
};

/** A staff session; `allowMfaPending` lets password-only sessions through (two-step endpoints). */
export function requireStaffSession(options: {
  allowMfaPending: boolean;
}): preHandlerAsyncHookHandler {
  return async (request) => {
    const auth = request.auth;
    if (!auth || auth.kind !== 'staff') throw unauthorized();
    if (auth.mfaPending && !options.allowMfaPending) throw mfaRequired();
  };
}

/** A customer session in any status the auth plugin admits (pending or active). */
export const requirePortalSession: preHandlerAsyncHookHandler = async (request) => {
  if (!request.auth || request.auth.kind !== 'portal') throw unauthorized();
};

/** Any session, including staff waiting for two-step verification. */
export const requireAnySession: preHandlerAsyncHookHandler = async (request) => {
  if (!request.auth) throw unauthorized();
};

export function staffAuthOf(request: FastifyRequest): StaffAuth {
  if (request.auth?.kind !== 'staff') throw unauthorized();
  return request.auth;
}

export function portalAuthOf(request: FastifyRequest): PortalAuth {
  if (request.auth?.kind !== 'portal') throw unauthorized();
  return request.auth;
}
