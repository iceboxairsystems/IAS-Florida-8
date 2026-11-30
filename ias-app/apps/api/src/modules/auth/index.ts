/**
 * Module: auth
 * Owner: security agent: sign-in for staff (password + 2FA) and customers (one-time code), sessions, sign-up.
 *
 * Routes (mounted at /api/v1, see routes.public.ts):
 *   POST   /auth/staff/login                 email + password -> session (two-step may be pending)
 *   POST   /auth/staff/mfa/setup             start authenticator setup (otpauth URI)
 *   POST   /auth/staff/mfa/enable            confirm setup with a code -> recovery codes + new session
 *   POST   /auth/staff/mfa/verify            second step of sign-in (code or recovery code) -> new session
 *   POST   /auth/staff/mfa/recovery-codes    new recovery codes (needs a current code)
 *   POST   /auth/staff/accept-invite         set password from invite link -> session
 *   POST   /auth/staff/forgot-password       email a reset link (always 202)
 *   POST   /auth/staff/reset-password        set password from reset link, sign out everywhere
 *   POST   /auth/portal/request-code         text/email a sign-in code (always 202)
 *   POST   /auth/portal/register             new customer sign-up (always 202)
 *   POST   /auth/portal/verify-code          code -> session
 *   DELETE /auth/portal/account              customer deletes their account
 *   GET    /auth/me                          who is signed in and what comes next
 *   POST   /auth/logout, /auth/logout-all
 */
import type { ApiModule } from '../types';
import { authPublicRoutes } from './routes.public';

export const authModule: ApiModule = {
  name: 'auth',
  public: authPublicRoutes,
};

/** For other modules (team, scripts). */
export { resetStaffMfa, sendStaffInvite, changeOwnPassword } from './staff.service';
export { revokeAllSessions, revokeSession } from './sessions';
export { auditAuth, voidActionTokens, createActionToken, actionLink } from './common';
/** Daily housekeeping for the worker. */
export { purgeExpiredAuthRecords } from './maintenance';
