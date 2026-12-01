import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  idParams,
  idSchema,
  invoiceFromJobSchema,
  invoiceListQuerySchema,
  invoicePdfQuerySchema,
  repriceInvoiceSchema,
  voidInvoiceSchema,
} from '@ias/shared';
import { audit } from '../../lib/audit';
import { parse } from '../../lib/validate';
import { routeRateLimit } from '../../lib/rate-limit';
import { canSeeCosts, requireStaff, staffOf } from '../../plugins/auth';
import { sendPdf } from '../../lib/pdf';
import { tokenFileUrl } from '../files/service';
import {
  buildInvoiceForJob,
  getInvoiceDto,
  issueInvoice,
  listInvoices,
  loadInvoiceBundle,
  renderInvoicePdfFor,
  repriceInvoice,
  resendInvoice,
  voidInvoice,
  type InvoiceScope,
} from './service';

const jobParams = z.object({ jobId: idSchema });

function scopeOf(request: FastifyRequest): InvoiceScope {
  const staff = staffOf(request);
  return { kind: 'staff', staffId: staff.id, role: staff.role, includeCosts: canSeeCosts(request) };
}

export const invoicesTeamRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;
  // Everyone who collects payments can read invoices; technicians only those of their own jobs.
  const read = requireStaff('payments.collect');
  const write = requireStaff('invoices.write');

  app.get('/invoices', { preHandler: read }, async (request) => {
    const query = parse(invoiceListQuerySchema, request.query);
    return listInvoices(db, query, scopeOf(request));
  });

  app.get('/invoices/:id', { preHandler: read }, async (request) => {
    const { id } = parse(idParams, request.params);
    return getInvoiceDto(db, id, scopeOf(request));
  });

  app.get('/invoices/:id/pdf', { preHandler: read, config: routeRateLimit('pdf') }, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const { lang } = parse(invoicePdfQuerySchema, request.query);
    const { pdf, filename } = await renderInvoicePdfFor(db, id, scopeOf(request), lang);
    return sendPdf(reply, pdf, filename);
  });

  /** Short-lived link to the PDF for the system browser / a new tab (same access as /pdf). */
  app.get('/invoices/:id/pdf-url', { preHandler: read, config: routeRateLimit('pdf') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { lang } = parse(invoicePdfQuerySchema, request.query);
    await loadInvoiceBundle(db, id, scopeOf(request));
    return tokenFileUrl(app.deps.config, request, { kind: 'invoice_pdf', id, lang: lang ?? null });
  });

  /** Office: build the invoice of a completed job now (the same rules as the automatic one). */
  app.post('/invoices/from-job/:jobId', { preHandler: write }, async (request, reply) => {
    const { jobId } = parse(jobParams, request.params);
    const input = parse(invoiceFromJobSchema, request.body ?? {});
    const staff = staffOf(request);
    const { invoiceId, created } = await buildInvoiceForJob(db, jobId, staff.id, {
      issue: input.issue,
      ...(input.overrides ? { overrides: input.overrides } : {}),
      overrideReason: input.reason ?? null,
    });
    const invoice = invoiceId ? await getInvoiceDto(db, invoiceId, scopeOf(request)) : null;
    return reply.status(created ? 201 : 200).send({ invoice, created });
  });

  app.post('/invoices/:id/reprice', { preHandler: write }, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(repriceInvoiceSchema, request.body);
    const scope = scopeOf(request);
    const { beforeCents, afterCents } = await repriceInvoice(
      db,
      id,
      scope,
      input.overrides,
      input.reason,
    );
    await audit(db, request, {
      action: 'invoice.repriced',
      entityType: 'invoice',
      entityId: id,
      metadata: { overrides: input.overrides, reason: input.reason, beforeCents, afterCents },
    });
    return getInvoiceDto(db, id, scope);
  });

  app.post('/invoices/:id/issue', { preHandler: write }, async (request) => {
    const { id } = parse(idParams, request.params);
    const scope = scopeOf(request);
    await issueInvoice(db, id, scope);
    await audit(db, request, { action: 'invoice.issued', entityType: 'invoice', entityId: id });
    return getInvoiceDto(db, id, scope);
  });

  app.post('/invoices/:id/void', { preHandler: requireStaff('invoices.void') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { reason } = parse(voidInvoiceSchema, request.body);
    const scope = scopeOf(request);
    await voidInvoice(db, id, scope, reason);
    await audit(db, request, {
      action: 'invoice.voided',
      entityType: 'invoice',
      entityId: id,
      metadata: { reason },
    });
    return getInvoiceDto(db, id, scope);
  });

  app.post('/invoices/:id/send', { preHandler: write }, async (request) => {
    const { id } = parse(idParams, request.params);
    const scope = scopeOf(request);
    await resendInvoice(db, id, scope);
    await audit(db, request, { action: 'invoice.sent', entityType: 'invoice', entityId: id });
    return getInvoiceDto(db, id, scope);
  });
};
