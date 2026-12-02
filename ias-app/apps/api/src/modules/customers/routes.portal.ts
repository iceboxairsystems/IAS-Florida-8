/**
 * Client-app routes (/api/v1/portal): profile, home summary, properties and
 * equipment of the signed-in customer. Every query is scoped by
 * portalOf(request).customerId; ids of other customers' records are a 404.
 */
import type { FastifyPluginAsync } from 'fastify';
import { idParams, portalMeUpdateSchema, portalPropertyCreateSchema, qrTokenParams } from '@ias/shared';
import { portalOf, requirePortal } from '../../plugins/auth';
import { parse } from '../../lib/validate';
import { routeRateLimit } from '../../lib/rate-limit';
import { getPortalHome, getPortalMe, updatePortalMe } from './portal.service';
import { lookupQrForPortal } from './qr.service';
import {
  createPortalProperty,
  getPortalEquipmentDetail,
  listPortalProperties,
} from './properties.service';

export const customersPortalRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;
  const guard = { preHandler: requirePortal() };

  app.get('/me', guard, async (request) => {
    const me = portalOf(request);
    return getPortalMe(db, me.id, me.customerId);
  });

  app.patch('/me', guard, async (request) => {
    const me = portalOf(request);
    const input = parse(portalMeUpdateSchema, request.body);
    return db.transaction((tx) => updatePortalMe(tx, request, me.id, me.customerId, input));
  });

  app.get('/home', guard, async (request) => getPortalHome(db, portalOf(request).customerId));

  app.get('/properties', guard, async (request) => ({
    items: await listPortalProperties(db, portalOf(request).customerId),
  }));

  app.post('/properties', { ...guard, config: routeRateLimit('portalPropertyCreate') }, async (request, reply) => {
    const { customerId } = portalOf(request);
    const input = parse(portalPropertyCreateSchema, request.body);
    const property = await db.transaction((tx) =>
      createPortalProperty(tx, request, customerId, input),
    );
    return reply.status(201).send(property);
  });

  app.get('/equipment/:id', guard, async (request) => {
    const { id } = parse(idParams, request.params);
    return getPortalEquipmentDetail(db, portalOf(request).customerId, id);
  });

  /** A scanned sticker: the customer's own unit, or 404 (never says whether the code exists). */
  app.get('/qr/:token', { ...guard, config: routeRateLimit('portalQrLookup') }, async (request) => {
    const { token } = parse(qrTokenParams, request.params);
    return lookupQrForPortal(db, portalOf(request).customerId, token);
  });
};
