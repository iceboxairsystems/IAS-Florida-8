/**
 * Team routes, mounted at /api/v1/team.
 *   GET    /staff                     jobs.schedule  (owner: everyone incl. inactive; dispatcher: active, basic info)
 *   POST   /staff                     team.manage    create + email invite
 *   PATCH  /staff/:id                 team.manage    name, phone, role, color, active, language
 *   POST   /staff/:id/reset-mfa       team.manage    (owner) turn off someone's two-step verification
 *   POST   /staff/:id/resend-invite   team.manage
 *   GET    /me                        any staff      own profile
 *   PATCH  /me                        any staff      own profile / password
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import {
  createStaffSchema,
  idParams,
  updateMeSchema,
  updateStaffSchema,
  type StaffListResponse,
  type StaffMember,
  type TeamMe,
} from '@ias/shared';
import { parse } from '../../lib/validate';
import { requireStaff, staffOf } from '../../plugins/auth';
import { staffAuthOf } from '../auth/guards';
import { toStaffMember, toStaffMemberBasic, toTeamMe } from './dto';
import {
  createStaff,
  getMe,
  listStaff,
  resendInvite,
  resetMfaFor,
  updateMe,
  updateStaff,
} from './service';

export const teamRoutes: FastifyPluginAsync = async (app) => {
  const ctx = (request: FastifyRequest) => ({ db: app.deps.db, config: app.deps.config, request });

  app.get(
    '/staff',
    { preHandler: requireStaff('jobs.schedule') },
    async (request): Promise<StaffListResponse> => {
      const { rows, full } = await listStaff(app.deps.db, staffOf(request).role);
      return { items: rows.map((row) => (full ? toStaffMember(row) : toStaffMemberBasic(row))) };
    },
  );

  app.post(
    '/staff',
    { preHandler: requireStaff('team.manage') },
    async (request, reply): Promise<StaffMember> => {
      const input = parse(createStaffSchema, request.body);
      const row = await createStaff(ctx(request), input);
      reply.status(201);
      return toStaffMember(row);
    },
  );

  app.patch(
    '/staff/:id',
    { preHandler: requireStaff('team.manage') },
    async (request): Promise<StaffMember> => {
      const { id } = parse(idParams, request.params);
      const input = parse(updateStaffSchema, request.body);
      return toStaffMember(await updateStaff(ctx(request), staffOf(request), id, input));
    },
  );

  app.post(
    '/staff/:id/reset-mfa',
    { preHandler: requireStaff('team.manage') },
    async (request): Promise<StaffMember> => {
      const { id } = parse(idParams, request.params);
      return toStaffMember(await resetMfaFor(ctx(request), staffOf(request), id));
    },
  );

  app.post(
    '/staff/:id/resend-invite',
    { preHandler: requireStaff('team.manage') },
    async (request): Promise<StaffMember> => {
      const { id } = parse(idParams, request.params);
      return toStaffMember(await resendInvite(ctx(request), id));
    },
  );

  app.get('/me', { preHandler: requireStaff() }, async (request): Promise<TeamMe> => {
    return toTeamMe(await getMe(app.deps.db, staffOf(request).id));
  });

  app.patch('/me', { preHandler: requireStaff() }, async (request): Promise<TeamMe> => {
    const input = parse(updateMeSchema, request.body);
    return toTeamMe(await updateMe(ctx(request), staffAuthOf(request), input));
  });
};
