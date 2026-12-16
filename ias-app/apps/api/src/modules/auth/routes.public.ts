/**
 * Sign-in endpoints, mounted at /api/v1/auth. No session is needed to call
 * most of them; each one has its own strict per-IP rate limit.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import {
  acceptInviteSchema,
  forgotPasswordSchema,
  mfaEnableSchema,
  mfaSetupSchema,
  mfaVerifySchema,
  portalRegisterSchema,
  portalRequestCodeSchema,
  portalVerifyCodeSchema,
  recoveryCodesRegenerateSchema,
  resetPasswordSchema,
  staffLoginSchema,
  type AcceptedResponse,
  type PortalCodeRequestedResponse,
  type PortalVerifyCodeResponse,
  type AccountDeletedResponse,
  type AuthSessionResponse,
  type MeResponse,
  type MfaEnableResponse,
  type MfaSetupResponse,
  type RecoveryCodesResponse,
} from '@ias/shared';
import { portalUsers, staffUsers } from '../../db/schema';
import { mfaRequired, unauthorized } from '../../lib/errors';
import { parse } from '../../lib/validate';
import { auditAuth } from './common';
import { portalNextStep, staffNextStep, toPortalWho, toStaffWho } from './dto';
import {
  portalAuthOf,
  requireAnySession,
  requireAppRequest,
  requirePortalSession,
  requireStaffSession,
  staffAuthOf,
} from './guards';
import { loadAuthLimits, responseFloor, UnknownAccountThrottle, type RateRule } from './limits';
import {
  deletePortalAccount,
  portalSignInPayload,
  registerPortalUser,
  requestPortalCode,
  verifyPortalCode,
} from './portal.service';
import { clearSessionCookie, deliverSession, revokeAllSessions, revokeSession } from './sessions';
import {
  acceptInvite,
  mfaEnable,
  mfaSetup,
  mfaVerify,
  regenerateRecoveryCodes,
  requestPasswordReset,
  resetPassword,
  staffLogin,
} from './staff.service';

/** Per-IP limit for one route (separate counter per route, in memory). */
const perIp = (rule: RateRule) => ({
  rateLimit: {
    max: rule.max,
    timeWindow: rule.windowMs,
    keyGenerator: (request: FastifyRequest) => `ip:${request.ip}`,
  },
});

export const authPublicRoutes: FastifyPluginAsync = async (app) => {
  const limits = loadAuthLimits();
  const throttle = new UnknownAccountThrottle();
  const ctx = (request: FastifyRequest) => ({ db: app.deps.db, config: app.deps.config, request });

  // Responses here can carry session tokens, authenticator secrets and recovery codes: never cache them.
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('Pragma', 'no-cache');
    return payload;
  });

  // -------------------------------------------------------------------------
  // Staff
  // -------------------------------------------------------------------------

  app.post(
    '/auth/staff/login',
    { config: perIp(limits.rate.staffLogin), preHandler: requireAppRequest },
    async (request, reply): Promise<AuthSessionResponse> => {
      const input = parse(staffLoginSchema, request.body);
      const result = await staffLogin({ ...ctx(request), throttle }, input);
      return {
        who: result.who,
        next: result.next,
        ...deliverSession(reply, app.deps.config, result.session),
      };
    },
  );

  app.post(
    '/auth/staff/mfa/setup',
    {
      config: perIp(limits.rate.staffMfa),
      preHandler: [requireAppRequest, requireStaffSession({ allowMfaPending: true })],
    },
    async (request): Promise<MfaSetupResponse> => {
      const input = parse(mfaSetupSchema, request.body ?? {});
      return mfaSetup(ctx(request), staffAuthOf(request), input);
    },
  );

  app.post(
    '/auth/staff/mfa/enable',
    {
      config: perIp(limits.rate.staffMfa),
      preHandler: [requireAppRequest, requireStaffSession({ allowMfaPending: true })],
    },
    async (request, reply): Promise<MfaEnableResponse> => {
      const input = parse(mfaEnableSchema, request.body);
      const result = await mfaEnable(ctx(request), staffAuthOf(request), input);
      return {
        who: result.who,
        next: result.next,
        recoveryCodes: result.recoveryCodes,
        ...deliverSession(reply, app.deps.config, result.session),
      };
    },
  );

  app.post(
    '/auth/staff/mfa/verify',
    {
      config: perIp(limits.rate.staffMfa),
      preHandler: [requireAppRequest, requireStaffSession({ allowMfaPending: true })],
    },
    async (request, reply): Promise<AuthSessionResponse> => {
      const input = parse(mfaVerifySchema, request.body);
      const result = await mfaVerify(ctx(request), staffAuthOf(request), input);
      return {
        who: result.who,
        next: result.next,
        ...deliverSession(reply, app.deps.config, result.session),
      };
    },
  );

  app.post(
    '/auth/staff/mfa/recovery-codes',
    {
      config: perIp(limits.rate.staffMfa),
      preHandler: [requireAppRequest, requireStaffSession({ allowMfaPending: false })],
    },
    async (request): Promise<RecoveryCodesResponse> => {
      const input = parse(recoveryCodesRegenerateSchema, request.body);
      return {
        recoveryCodes: await regenerateRecoveryCodes(ctx(request), staffAuthOf(request), input),
      };
    },
  );

  app.post(
    '/auth/staff/accept-invite',
    { config: perIp(limits.rate.staffActionToken), preHandler: requireAppRequest },
    async (request, reply): Promise<AuthSessionResponse> => {
      const input = parse(acceptInviteSchema, request.body);
      const result = await acceptInvite(ctx(request), input);
      return {
        who: result.who,
        next: result.next,
        ...deliverSession(reply, app.deps.config, result.session),
      };
    },
  );

  app.post(
    '/auth/staff/forgot-password',
    { config: perIp(limits.rate.staffForgotPassword), preHandler: requireAppRequest },
    async (request, reply): Promise<AcceptedResponse> => {
      const startedAt = Date.now();
      const input = parse(forgotPasswordSchema, request.body);
      await requestPasswordReset(ctx(request), input);
      await responseFloor(startedAt, limits.responseFloorMs);
      reply.status(202);
      return { ok: true };
    },
  );

  app.post(
    '/auth/staff/reset-password',
    { config: perIp(limits.rate.staffActionToken), preHandler: requireAppRequest },
    async (request): Promise<AcceptedResponse> => {
      const input = parse(resetPasswordSchema, request.body);
      await resetPassword(ctx(request), input);
      return { ok: true };
    },
  );

  // -------------------------------------------------------------------------
  // Customers (client app)
  // -------------------------------------------------------------------------

  app.post(
    '/auth/portal/request-code',
    { config: perIp(limits.rate.portalRequestCode), preHandler: requireAppRequest },
    async (request, reply): Promise<PortalCodeRequestedResponse> => {
      const startedAt = Date.now();
      const input = parse(portalRequestCodeSchema, request.body);
      const { demoCode } = await requestPortalCode(ctx(request), input);
      await responseFloor(startedAt, limits.responseFloorMs);
      reply.status(202);
      return { ok: true, ...(demoCode ? { demoCode } : {}) };
    },
  );

  app.post(
    '/auth/portal/register',
    { config: perIp(limits.rate.portalRegister), preHandler: requireAppRequest },
    async (request, reply): Promise<PortalCodeRequestedResponse> => {
      const startedAt = Date.now();
      const input = parse(portalRegisterSchema, request.body);
      const { demoCode } = await registerPortalUser(ctx(request), input);
      await responseFloor(startedAt, limits.responseFloorMs);
      reply.status(202);
      return { ok: true, ...(demoCode ? { demoCode } : {}) };
    },
  );

  app.post(
    '/auth/portal/verify-code',
    { config: perIp(limits.rate.portalVerifyCode), preHandler: requireAppRequest },
    async (request, reply): Promise<PortalVerifyCodeResponse> => {
      const input = parse(portalVerifyCodeSchema, request.body);
      const { user, session } = await verifyPortalCode(ctx(request), input);
      // Rejected or disabled: the person proved the contact is theirs, so they may learn the
      // outcome, but no session is issued (every /portal route would refuse it anyway).
      if (!session) return { who: toPortalWho(user), next: 'account_closed' };
      return { ...portalSignInPayload(user), ...deliverSession(reply, app.deps.config, session) };
    },
  );

  app.delete(
    '/auth/portal/account',
    {
      config: perIp(limits.rate.accountActions),
      preHandler: [requireAppRequest, requirePortalSession],
    },
    async (request, reply): Promise<AccountDeletedResponse> => {
      const { message } = await deletePortalAccount(ctx(request), portalAuthOf(request));
      clearSessionCookie(reply, app.deps.config);
      return { deleted: true, message };
    },
  );

  // -------------------------------------------------------------------------
  // Both
  // -------------------------------------------------------------------------

  app.get('/auth/me', { preHandler: requireAnySession }, async (request): Promise<MeResponse> => {
    const auth = request.auth!;
    if (auth.kind === 'staff') {
      const [staff] = await app.deps.db
        .select()
        .from(staffUsers)
        .where(eq(staffUsers.id, auth.staff.id))
        .limit(1);
      if (!staff) throw unauthorized();
      const session = { mfaPending: auth.mfaPending };
      return { who: toStaffWho(staff, session), next: staffNextStep(staff, session) };
    }
    const [user] = await app.deps.db
      .select()
      .from(portalUsers)
      .where(eq(portalUsers.id, auth.portalUser.id))
      .limit(1);
    if (!user) throw unauthorized();
    return { who: toPortalWho(user), next: portalNextStep(user) };
  });

  app.post('/auth/logout', { preHandler: requireAppRequest }, async (request, reply) => {
    if (request.auth) {
      await revokeSession(app.deps.db, request.auth.sessionId);
      await auditAuth(app.deps.db, request, {
        action: 'auth.logout',
        entityType: request.auth.kind === 'staff' ? 'staff_user' : 'portal_user',
        entityId:
          request.auth.kind === 'staff' ? request.auth.staff.id : request.auth.portalUser.id,
      });
    }
    clearSessionCookie(reply, app.deps.config);
    return reply.status(204).send();
  });

  app.post(
    '/auth/logout-all',
    {
      config: perIp(limits.rate.accountActions),
      preHandler: [requireAppRequest, requireAnySession],
    },
    async (request, reply) => {
      const auth = request.auth!;
      // Someone who only knows the password (two-step still pending) can't sign the owner out everywhere.
      if (auth.kind === 'staff' && auth.mfaPending) throw mfaRequired();
      const subjectType = auth.kind;
      const subjectId = auth.kind === 'staff' ? auth.staff.id : auth.portalUser.id;
      const revoked = await revokeAllSessions(app.deps.db, subjectType, subjectId);
      await auditAuth(app.deps.db, request, {
        action: 'auth.logout_all',
        entityType: subjectType === 'staff' ? 'staff_user' : 'portal_user',
        entityId: subjectId,
        metadata: { sessionsRevoked: revoked },
      });
      clearSessionCookie(reply, app.deps.config);
      return reply.status(204).send();
    },
  );
};
