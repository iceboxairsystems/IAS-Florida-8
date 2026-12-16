/**
 * Client-app routes (/api/v1/portal): profile, home summary, properties and
 * equipment of the signed-in customer. Every query is scoped by
 * portalOf(request).customerId; ids of other customers' records are a 404.
 */
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  idParams,
  languageSchema,
  portalMeUpdateSchema,
  portalPropertyCreateSchema,
  qrTokenParams,
  type PortalMeUpdateResponse,
} from '@ias/shared';
import type { preHandlerAsyncHookHandler } from 'fastify';
import { portalOf, requirePortal } from '../../plugins/auth';
import { forbidden, unauthorized } from '../../lib/errors';
import { parse } from '../../lib/validate';
import { routeRateLimit } from '../../lib/rate-limit';
import { getPortalHome, getPortalMe, updatePendingLanguage, updatePortalMe } from './portal.service';
import { lookupQrForPortal } from './qr.service';
import {
  createPortalProperty,
  getPortalEquipmentDetail,
  listPortalProperties,
} from './properties.service';

/** What a sign-up waiting for approval may change: its language, nothing else. */
const pendingLanguageSchema = z.object({ language: languageSchema }).strict();

export const customersPortalRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;
  const guard = { preHandler: requirePortal() };

  app.get('/me', guard, async (request) => {
    const me = portalOf(request);
    return getPortalMe(db, me.id, me.customerId);
  });

  /** Any customer session, approved or not (the handler decides what a pending account may change). */
  const anyPortalSession: preHandlerAsyncHookHandler = async (request) => {
    if (!request.auth || request.auth.kind !== 'portal') throw unauthorized();
  };

  app.patch('/me', { preHandler: anyPortalSession }, async (request): Promise<PortalMeUpdateResponse> => {
    const auth = request.auth!;
    if (auth.kind !== 'portal') throw unauthorized();
    const approved = auth.portalUser.status === 'active' && auth.portalUser.customerId;
    if (!approved) {
      // Waiting for approval: the person may pick their language (the pending screen and the
      // messages follow it); anything else waits for the office, exactly like every other portal route.
      const languageOnly = pendingLanguageSchema.safeParse(request.body);
      if (!languageOnly.success) throw forbidden('Your account is waiting for approval from our office');
      return db.transaction((tx) => updatePendingLanguage(tx, request, auth.portalUser.id, languageOnly.data.language));
    }
    const input = parse(portalMeUpdateSchema, request.body);
    const me = portalOf(request);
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
