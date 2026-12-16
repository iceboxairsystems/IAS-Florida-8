import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import {
  declineEstimateSchema,
  estimateListQuerySchema,
  estimatePdfQuerySchema,
  idParams,
  signEstimateSchema,
} from '@ias/shared';
import { audit } from '../../lib/audit';
import { forbidden } from '../../lib/errors';
import { parse } from '../../lib/validate';
import { routeRateLimit } from '../../lib/rate-limit';
import { portalOf, requirePortal } from '../../plugins/auth';
import { sendPdf } from '../../lib/pdf';
import {
  declineEstimate,
  getEstimateDto,
  listEstimates,
  loadEstimateBundle,
  markEstimateViewed,
  renderEstimatePdfFor,
  type EstimateScope,
} from './service';
import { tokenFileUrl } from '../files/service';
import { buildInvoiceForSignedEstimate } from '../invoices/service';
import { signEstimate } from './sign';

type PortalScope = Extract<EstimateScope, { kind: 'portal' }>;

/** Always scoped to the signed-in customer; never trusts a customer id from the app. */
function scopeOf(request: FastifyRequest): PortalScope {
  const user = portalOf(request);
  return {
    kind: 'portal',
    customerId: user.customerId,
    portalUserId: user.id,
    canApprove: user.canApprove,
  };
}

function assertCanApprove(scope: PortalScope): void {
  if (!scope.canApprove)
    throw forbidden('Only people authorized to approve work for this account can do this');
}

export const estimatesPortalRoutes: FastifyPluginAsync = async (app) => {
  const { db, storage } = app.deps;
  const guard = requirePortal();

  app.get('/estimates', { preHandler: guard }, async (request) => {
    const query = parse(estimateListQuerySchema, request.query);
    return listEstimates(db, query, scopeOf(request));
  });

  app.get('/estimates/:id', { preHandler: guard }, async (request) => {
    const { id } = parse(idParams, request.params);
    const scope = scopeOf(request);
    await loadEstimateBundle(db, id, scope);
    await markEstimateViewed(db, id);
    return getEstimateDto(db, id, scope);
  });

  app.post('/estimates/:id/sign', { preHandler: guard }, async (request) => {
    const { id } = parse(idParams, request.params);
    const scope = scopeOf(request);
    assertCanApprove(scope);
    const input = parse(signEstimateSchema, request.body);
    await signEstimate(db, storage, request, id, scope, input, {
      signedVia: 'client_app',
      staffUserId: null,
      portalUserId: scope.portalUserId,
      ip: request.ip ?? null,
      userAgent: request.headers['user-agent']?.slice(0, 500) ?? null,
    });
    // Signed after the visit was completed: bill the approved work now instead of losing it.
    await buildInvoiceForSignedEstimate(db, id, null);
    return getEstimateDto(db, id, scope);
  });

  app.post('/estimates/:id/decline', { preHandler: guard }, async (request) => {
    const { id } = parse(idParams, request.params);
    const scope = scopeOf(request);
    assertCanApprove(scope);
    const { reason } = parse(declineEstimateSchema, request.body ?? {});
    await declineEstimate(db, id, scope, reason ?? null);
    await audit(db, request, {
      action: 'estimate.declined',
      entityType: 'estimate',
      entityId: id,
      metadata: { via: 'client_app' },
    });
    return getEstimateDto(db, id, scope);
  });

  app.get('/estimates/:id/pdf', { preHandler: guard, config: routeRateLimit('pdf') }, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const { lang } = parse(estimatePdfQuerySchema, request.query);
    const { pdf, filename } = await renderEstimatePdfFor(db, storage, id, scopeOf(request), lang);
    return sendPdf(reply, pdf, filename);
  });

  /** Short-lived link to the PDF for the system browser / a new tab (same access as /pdf). */
  app.get('/estimates/:id/pdf-url', { preHandler: guard, config: routeRateLimit('pdf') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { lang } = parse(estimatePdfQuerySchema, request.query);
    await loadEstimateBundle(db, id, scopeOf(request));
    return tokenFileUrl(app.deps.config, request, { kind: 'estimate_pdf', id, lang: lang ?? null });
  });
};
