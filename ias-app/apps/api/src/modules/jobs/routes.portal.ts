/**
 * Client app routes for visits (/api/v1/portal). Always scoped by the
 * signed-in customer (portalOf(request).customerId); another customer's
 * visits and files are a 404.
 */
import type { FastifyPluginAsync } from 'fastify';
import { attachmentFileQuerySchema, idParams, portalVisitsQuerySchema } from '@ias/shared';
import { parse } from '../../lib/validate';
import { portalOf, requirePortal } from '../../plugins/auth';
import { attachmentFileUrl } from '../files/service';
import { sendAttachmentFile } from './field.service';
import { getPortalAttachment, getPortalVisit, listPortalVisits } from './portal.service';

export const jobsPortalRoutes: FastifyPluginAsync = async (app) => {
  const { db, storage } = app.deps;

  app.get('/visits', { preHandler: requirePortal() }, async (request) => {
    const { customerId } = portalOf(request);
    const query = parse(portalVisitsQuerySchema, request.query);
    return listPortalVisits(db, customerId, query);
  });

  app.get('/visits/:id', { preHandler: requirePortal() }, async (request) => {
    const { customerId } = portalOf(request);
    const { id } = parse(idParams, request.params);
    return getPortalVisit(db, customerId, id);
  });

  app.get('/attachments/:id/file', { preHandler: requirePortal() }, async (request, reply) => {
    const { customerId } = portalOf(request);
    const { id } = parse(idParams, request.params);
    const { size } = parse(attachmentFileQuerySchema, request.query);
    const row = await getPortalAttachment(db, customerId, id);
    return sendAttachmentFile(reply, storage, row, size);
  });

  /** Short-lived link for <img> tags and the native app (same access as /file). */
  app.get('/attachments/:id/url', { preHandler: requirePortal() }, async (request) => {
    const { customerId } = portalOf(request);
    const { id } = parse(idParams, request.params);
    const { size } = parse(attachmentFileQuerySchema, request.query);
    const row = await getPortalAttachment(db, customerId, id);
    return attachmentFileUrl(app.deps, request, row, size);
  });
};
