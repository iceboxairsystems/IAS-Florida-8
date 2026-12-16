import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  createEstimateLineSchema,
  createEstimateOptionSchema,
  createEstimateSchema,
  declineEstimateSchema,
  estimateListQuerySchema,
  estimatePdfQuerySchema,
  estimateReorderSchema,
  idParams,
  idSchema,
  signEstimateSchema,
  updateEstimateLineSchema,
  updateEstimateOptionSchema,
  updateEstimateSchema,
  voidEstimateSchema,
} from '@ias/shared';
import { audit } from '../../lib/audit';
import { idempotentRoute } from '../../plugins/idempotency';
import { buildInvoiceForSignedEstimate } from '../invoices/service';
import { sendPdf } from '../../lib/pdf';
import { parse } from '../../lib/validate';
import { routeRateLimit } from '../../lib/rate-limit';
import { canSeeCosts, requireStaff, staffOf } from '../../plugins/auth';
import {
  addLine,
  addOption,
  createEstimate,
  declineEstimate,
  deleteLine,
  deleteOption,
  duplicateEstimate,
  duplicateOption,
  getEstimateDto,
  listEstimates,
  loadEstimateBundle,
  recommendOption,
  renderEstimatePdfFor,
  reorderLines,
  reorderOptions,
  sendEstimate,
  updateEstimate,
  updateLine,
  updateOption,
  voidEstimate,
  type EstimateScope,
} from './service';
import { tokenFileUrl } from '../files/service';
import { signEstimate } from './sign';

const optionParams = z.object({ id: idSchema, optionId: idSchema });
const lineParams = z.object({ id: idSchema, lineId: idSchema });

type StaffScope = Extract<EstimateScope, { kind: 'staff' }>;

function scopeOf(request: FastifyRequest): StaffScope {
  const staff = staffOf(request);
  return { kind: 'staff', staffId: staff.id, role: staff.role, includeCosts: canSeeCosts(request) };
}

export const estimatesTeamRoutes: FastifyPluginAsync = async (app) => {
  const { db, storage } = app.deps;
  const write = requireStaff('estimates.write');

  app.get('/estimates', { preHandler: write }, async (request) => {
    const query = parse(estimateListQuerySchema, request.query);
    return listEstimates(db, query, scopeOf(request));
  });

  app.post('/estimates', { preHandler: write }, async (request, reply) => {
    const input = parse(createEstimateSchema, request.body);
    const staff = staffOf(request);
    const id = await createEstimate(db, input, staff);
    await audit(db, request, { action: 'estimate.created', entityType: 'estimate', entityId: id });
    return reply.status(201).send(await getEstimateDto(db, id, scopeOf(request)));
  });

  app.get('/estimates/:id', { preHandler: write }, async (request) => {
    const { id } = parse(idParams, request.params);
    return getEstimateDto(db, id, scopeOf(request));
  });

  app.patch('/estimates/:id', { preHandler: write }, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(updateEstimateSchema, request.body);
    const scope = scopeOf(request);
    await updateEstimate(db, id, scope, input);
    if (input.jobId) {
      await audit(db, request, {
        action: 'estimate.job_linked',
        entityType: 'estimate',
        entityId: id,
        metadata: { jobId: input.jobId },
      });
    }
    return getEstimateDto(db, id, scope);
  });

  app.post('/estimates/:id/duplicate', { preHandler: write }, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const scope = scopeOf(request);
    const copyId = await duplicateEstimate(db, id, scope);
    await audit(db, request, {
      action: 'estimate.duplicated',
      entityType: 'estimate',
      entityId: copyId,
      metadata: { from: id },
    });
    return reply.status(201).send(await getEstimateDto(db, copyId, scope));
  });

  // Options -----------------------------------------------------------------

  app.post('/estimates/:id/options', { preHandler: write }, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const input = parse(createEstimateOptionSchema, request.body);
    const scope = scopeOf(request);
    await addOption(db, id, scope, input);
    return reply.status(201).send(await getEstimateDto(db, id, scope));
  });

  app.post('/estimates/:id/options/reorder', { preHandler: write }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { ids } = parse(estimateReorderSchema, request.body);
    const scope = scopeOf(request);
    await reorderOptions(db, id, scope, ids);
    return getEstimateDto(db, id, scope);
  });

  app.patch('/estimates/:id/options/:optionId', { preHandler: write }, async (request) => {
    const { id, optionId } = parse(optionParams, request.params);
    const input = parse(updateEstimateOptionSchema, request.body);
    const scope = scopeOf(request);
    await updateOption(db, id, optionId, scope, input);
    return getEstimateDto(db, id, scope);
  });

  app.delete('/estimates/:id/options/:optionId', { preHandler: write }, async (request) => {
    const { id, optionId } = parse(optionParams, request.params);
    const scope = scopeOf(request);
    await deleteOption(db, id, optionId, scope);
    return getEstimateDto(db, id, scope);
  });

  app.post(
    '/estimates/:id/options/:optionId/duplicate',
    { preHandler: write },
    async (request, reply) => {
      const { id, optionId } = parse(optionParams, request.params);
      const scope = scopeOf(request);
      await duplicateOption(db, id, optionId, scope);
      return reply.status(201).send(await getEstimateDto(db, id, scope));
    },
  );

  app.post('/estimates/:id/options/:optionId/recommend', { preHandler: write }, async (request) => {
    const { id, optionId } = parse(optionParams, request.params);
    const scope = scopeOf(request);
    await recommendOption(db, id, optionId, scope);
    return getEstimateDto(db, id, scope);
  });

  // Lines -------------------------------------------------------------------

  app.post(
    '/estimates/:id/options/:optionId/lines',
    { preHandler: write },
    async (request, reply) => {
      const { id, optionId } = parse(optionParams, request.params);
      const input = parse(createEstimateLineSchema, request.body);
      const scope = scopeOf(request);
      await addLine(db, id, optionId, scope, input, request);
      return reply.status(201).send(await getEstimateDto(db, id, scope));
    },
  );

  app.post(
    '/estimates/:id/options/:optionId/lines/reorder',
    { preHandler: write },
    async (request) => {
      const { id, optionId } = parse(optionParams, request.params);
      const { ids } = parse(estimateReorderSchema, request.body);
      const scope = scopeOf(request);
      await reorderLines(db, id, optionId, scope, ids);
      return getEstimateDto(db, id, scope);
    },
  );

  app.patch('/estimates/:id/lines/:lineId', { preHandler: write }, async (request) => {
    const { id, lineId } = parse(lineParams, request.params);
    const input = parse(updateEstimateLineSchema, request.body);
    const scope = scopeOf(request);
    await updateLine(db, id, lineId, scope, input, request);
    return getEstimateDto(db, id, scope);
  });

  app.delete('/estimates/:id/lines/:lineId', { preHandler: write }, async (request) => {
    const { id, lineId } = parse(lineParams, request.params);
    const scope = scopeOf(request);
    await deleteLine(db, id, lineId, scope);
    return getEstimateDto(db, id, scope);
  });

  // Status ------------------------------------------------------------------

  // Sending honours Idempotency-Key, so a retried tap does not queue the message twice.
  app.post(
    '/estimates/:id/send',
    idempotentRoute({ preHandler: requireStaff('estimates.send') }),
    async (request) => {
      const { id } = parse(idParams, request.params);
      const scope = scopeOf(request);
      const { resent } = await sendEstimate(db, id, scope);
      await audit(db, request, {
        action: resent ? 'estimate.resent' : 'estimate.sent',
        entityType: 'estimate',
        entityId: id,
      });
      return getEstimateDto(db, id, scope);
    },
  );

  app.post('/estimates/:id/void', { preHandler: write }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { reason } = parse(voidEstimateSchema, request.body ?? {});
    const scope = scopeOf(request);
    await voidEstimate(db, id, scope, reason ?? null);
    await audit(db, request, {
      action: 'estimate.voided',
      entityType: 'estimate',
      entityId: id,
      metadata: { reason: reason ?? null },
    });
    return getEstimateDto(db, id, scope);
  });

  app.post('/estimates/:id/decline', { preHandler: write }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { reason } = parse(declineEstimateSchema, request.body ?? {});
    const scope = scopeOf(request);
    await declineEstimate(db, id, scope, reason ?? null);
    await audit(db, request, {
      action: 'estimate.declined',
      entityType: 'estimate',
      entityId: id,
      metadata: { via: 'team' },
    });
    return getEstimateDto(db, id, scope);
  });

  /** The customer signs on the technician's phone. */
  app.post('/estimates/:id/sign', { preHandler: write }, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(signEstimateSchema, request.body);
    const scope = scopeOf(request);
    await signEstimate(db, storage, request, id, scope, input, {
      signedVia: 'technician_device',
      staffUserId: scope.staffId,
      portalUserId: null,
      ip: request.ip ?? null,
      userAgent: request.headers['user-agent']?.slice(0, 500) ?? null,
    });
    // Signed after the visit was completed: bill the approved work now instead of losing it.
    await buildInvoiceForSignedEstimate(db, id, scope.staffId);
    return getEstimateDto(db, id, scope);
  });

  app.get('/estimates/:id/pdf', { preHandler: write, config: routeRateLimit('pdf') }, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const { lang } = parse(estimatePdfQuerySchema, request.query);
    const { pdf, filename } = await renderEstimatePdfFor(db, storage, id, scopeOf(request), lang);
    return sendPdf(reply, pdf, filename);
  });

  /** Short-lived link to the PDF for the system browser / a new tab (same access as /pdf). */
  app.get('/estimates/:id/pdf-url', { preHandler: write, config: routeRateLimit('pdf') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { lang } = parse(estimatePdfQuerySchema, request.query);
    await loadEstimateBundle(db, id, scopeOf(request));
    return tokenFileUrl(app.deps.config, request, { kind: 'estimate_pdf', id, lang: lang ?? null });
  });
};
