/**
 * Customer app: pay invoices, saved cards/bank accounts, autopay.
 * Every route is scoped to the signed-in customer (portalOf(request).customerId).
 */
import type { FastifyPluginAsync } from 'fastify';
import {
  autopaySchema,
  confirmSetupSchema,
  idParams,
  portalPaymentIntentSchema,
  portalPaymentListQuerySchema,
} from '@ias/shared';
import { assertPortalApprover, portalOf, requirePortal } from '../../plugins/auth';
import { parse } from '../../lib/validate';
import { routeRateLimit } from '../../lib/rate-limit';
import { loadInvoiceForPortal } from './core';
import { createInvoicePaymentIntent, listPortalPayments } from './intents';
import {
  confirmSetupIntent,
  createSetupIntent,
  listSavedMethods,
  removeSavedMethod,
  setAutopay,
} from './methods';

export const paymentsPortalRoutes: FastifyPluginAsync = async (app) => {
  const guard = { preHandler: requirePortal() };

  /** Pay an invoice: a PaymentIntent for the current balance (card or bank account). */
  app.post('/invoices/:id/payment-intent', { ...guard, config: routeRateLimit('paymentIntent') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const body = parse(portalPaymentIntentSchema, request.body ?? {});
    const me = portalOf(request);
    const invoice = await loadInvoiceForPortal(app.deps.db, id, me.customerId);
    return createInvoicePaymentIntent(app.deps, {
      invoice,
      channel: 'portal',
      savedPaymentMethodId: body.savedPaymentMethodId,
      portalUserId: me.id,
    });
  });

  /** The customer's payments; `invoiceId` narrows them to one invoice (another customer's invoice yields an empty page). */
  app.get('/payments', guard, async (request) => {
    const query = parse(portalPaymentListQuerySchema, request.query);
    return listPortalPayments(app.deps.db, portalOf(request).customerId, query);
  });

  app.get('/payment-methods', guard, async (request) => {
    return { items: await listSavedMethods(app.deps.db, portalOf(request).customerId) };
  });

  app.post('/payment-methods/setup-intent', { ...guard, config: routeRateLimit('setupIntent') }, async (request) => {
    const me = portalOf(request);
    return createSetupIntent(app.deps, me.customerId, me.id);
  });

  app.post('/payment-methods/confirm', guard, async (request) => {
    const body = parse(confirmSetupSchema, request.body ?? {});
    return confirmSetupIntent(app.deps, request, portalOf(request).customerId, body.setupIntentId);
  });

  app.delete('/payment-methods/:id', guard, async (request) => {
    const { id } = parse(idParams, request.params);
    await removeSavedMethod(app.deps, request, portalOf(request).customerId, id);
    return { ok: true };
  });

  /** Turn autopay on (card-on-file authorization) or off. */
  app.post('/autopay', guard, async (request) => {
    const body = parse(autopaySchema, request.body ?? {});
    // Turning autopay on is a card-on-file authorization; anyone on the account may turn it off.
    if (body.enabled) assertPortalApprover(request);
    const me = portalOf(request);
    return { items: await setAutopay(app.deps.db, request, me.customerId, body, me.id) };
  });
};
