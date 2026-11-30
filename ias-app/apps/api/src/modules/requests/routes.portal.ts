/**
 * Client-app routes (/api/v1/portal/requests): ask for a visit, list and
 * cancel requests. Always scoped to the signed-in customer.
 */
import type { FastifyPluginAsync } from 'fastify';
import { idParams, pageQuerySchema, portalServiceRequestCreateSchema } from '@ias/shared';
import { portalOf, requirePortal } from '../../plugins/auth';
import { parse } from '../../lib/validate';
import {
  cancelPortalRequest,
  createPortalRequest,
  getPortalRequest,
  listPortalRequests,
} from './service';

export const requestsPortalRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;
  const guard = { preHandler: requirePortal() };

  app.post('/requests', guard, async (request, reply) => {
    const me = portalOf(request);
    const input = parse(portalServiceRequestCreateSchema, request.body);
    const created = await db.transaction((tx) =>
      createPortalRequest(tx, request, { portalUserId: me.id, customerId: me.customerId }, input),
    );
    return reply.status(201).send(created);
  });

  app.get('/requests', guard, async (request) =>
    listPortalRequests(db, portalOf(request).customerId, parse(pageQuerySchema, request.query)),
  );

  app.get('/requests/:id', guard, async (request) => {
    const { id } = parse(idParams, request.params);
    return getPortalRequest(db, portalOf(request).customerId, id);
  });

  app.post('/requests/:id/cancel', guard, async (request) => {
    const { id } = parse(idParams, request.params);
    const { customerId } = portalOf(request);
    await db.transaction((tx) => cancelPortalRequest(tx, request, customerId, id));
    return getPortalRequest(db, customerId, id);
  });
};
