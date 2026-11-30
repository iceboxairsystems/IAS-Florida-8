/**
 * Team routes (/api/v1/team/requests): visit requests sent from the client app.
 * Scheduling a job from a request is done by the scheduling module, which
 * calls markRequestScheduled.
 */
import type { FastifyPluginAsync } from 'fastify';
import { idParams, serviceRequestDeclineSchema, serviceRequestListQuerySchema } from '@ias/shared';
import { requireStaff, staffOf } from '../../plugins/auth';
import { parse } from '../../lib/validate';
import { declineRequest, getRequest, listRequests } from './service';

export const requestsTeamRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;
  const guard = { preHandler: requireStaff('requests.manage') };

  app.get('/requests', guard, async (request) =>
    listRequests(db, parse(serviceRequestListQuerySchema, request.query)),
  );

  app.get('/requests/:id', guard, async (request) => {
    const { id } = parse(idParams, request.params);
    return getRequest(db, id);
  });

  app.post('/requests/:id/decline', guard, async (request) => {
    const { id } = parse(idParams, request.params);
    const { reason } = parse(serviceRequestDeclineSchema, request.body);
    const staff = staffOf(request);
    await db.transaction((tx) => declineRequest(tx, request, id, reason, staff.id));
    return getRequest(db, id);
  });
};
