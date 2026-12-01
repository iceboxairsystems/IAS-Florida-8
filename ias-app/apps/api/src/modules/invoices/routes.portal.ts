import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { idParams, invoiceListQuerySchema, invoicePdfQuerySchema } from '@ias/shared';
import { parse } from '../../lib/validate';
import { routeRateLimit } from '../../lib/rate-limit';
import { portalOf, requirePortal } from '../../plugins/auth';
import { sendPdf } from '../../lib/pdf';
import { tokenFileUrl } from '../files/service';
import { getInvoiceDto, listInvoices, loadInvoiceBundle, renderInvoicePdfFor, type InvoiceScope } from './service';

/** Always the signed-in customer's own invoices; drafts are never shown. */
function scopeOf(request: FastifyRequest): InvoiceScope {
  return { kind: 'portal', customerId: portalOf(request).customerId };
}

export const invoicesPortalRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;
  const guard = requirePortal();

  app.get('/invoices', { preHandler: guard }, async (request) => {
    const query = parse(invoiceListQuerySchema, request.query);
    return listInvoices(db, query, scopeOf(request));
  });

  app.get('/invoices/:id', { preHandler: guard }, async (request) => {
    const { id } = parse(idParams, request.params);
    return getInvoiceDto(db, id, scopeOf(request));
  });

  app.get('/invoices/:id/pdf', { preHandler: guard, config: routeRateLimit('pdf') }, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const { lang } = parse(invoicePdfQuerySchema, request.query);
    const { pdf, filename } = await renderInvoicePdfFor(db, id, scopeOf(request), lang);
    return sendPdf(reply, pdf, filename);
  });

  /** Short-lived link to the PDF for the system browser / a new tab (same access as /pdf). */
  app.get('/invoices/:id/pdf-url', { preHandler: guard, config: routeRateLimit('pdf') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { lang } = parse(invoicePdfQuerySchema, request.query);
    await loadInvoiceBundle(db, id, scopeOf(request));
    return tokenFileUrl(app.deps.config, request, { kind: 'invoice_pdf', id, lang: lang ?? null });
  });
};
