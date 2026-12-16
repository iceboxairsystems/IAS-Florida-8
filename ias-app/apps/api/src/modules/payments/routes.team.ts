/**
 * Staff app: collect card payments on site, record cash/check, refunds,
 * payment lists, and a customer's saved methods (brand/last4 only).
 */
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  can,
  idParams,
  idSchema,
  offlinePaymentSchema,
  paymentListQuerySchema,
  refundSchema,
  teamAutopaySchema,
  teamPaymentIntentSchema,
} from '@ias/shared';
import { requireStaff, staffOf } from '../../plugins/auth';
import { idempotentRoute } from '../../plugins/idempotency';
import { badRequest } from '../../lib/errors';
import { parse } from '../../lib/validate';
import { loadInvoiceForStaff } from './core';
import {
  createInvoicePaymentIntent,
  listTeamPayments,
  recordOfflinePayment,
  refundPayment,
} from './intents';
import { assertCustomerExists, listSavedMethods, removeSavedMethod, setAutopay } from './methods';

const customerMethodParams = z.object({ id: idSchema, methodId: idSchema });

export const paymentsTeamRoutes: FastifyPluginAsync = async (app) => {
  /** Card payment on the technician's phone for the invoice's current balance. */
  app.post(
    '/invoices/:id/payment-intent',
    { preHandler: requireStaff('payments.collect') },
    async (request) => {
      const { id } = parse(idParams, request.params);
      parse(teamPaymentIntentSchema, request.body ?? {});
      const staff = staffOf(request);
      const invoice = await loadInvoiceForStaff(app.deps.db, id, staff);
      return createInvoicePaymentIntent(app.deps, { invoice, channel: 'team', staffId: staff.id });
    },
  );

  // Cash/check and refunds honour Idempotency-Key: a double tap or a retried request records once.
  app.post(
    '/invoices/:id/payments/offline',
    idempotentRoute({ preHandler: requireStaff('payments.record_offline') }),
    async (request, reply) => {
      const { id } = parse(idParams, request.params);
      const body = parse(offlinePaymentSchema, request.body ?? {});
      const staff = staffOf(request);
      const invoice = await loadInvoiceForStaff(app.deps.db, id, staff);
      const payment = await recordOfflinePayment(app.deps, request, invoice, body, staff.id);
      return reply.status(201).send(payment);
    },
  );

  app.post(
    '/payments/:id/refund',
    idempotentRoute({ preHandler: requireStaff('payments.refund') }),
    async (request) => {
      const { id } = parse(idParams, request.params);
      const body = parse(refundSchema, request.body ?? {});
      return refundPayment(app.deps, request, id, body);
    },
  );

  /** Office: all payments with filters. Technicians: only the payments of an invoice of their job. */
  app.get('/payments', { preHandler: requireStaff('payments.collect') }, async (request) => {
    const query = parse(paymentListQuerySchema, request.query);
    const staff = staffOf(request);
    if (!can(staff.role, 'jobs.read_all')) {
      if (!query.invoiceId) throw badRequest('Choose an invoice to see its payments');
      await loadInvoiceForStaff(app.deps.db, query.invoiceId, staff);
      return listTeamPayments(app.deps.db, {
        ...query,
        customerId: undefined,
        membershipId: undefined,
      });
    }
    return listTeamPayments(app.deps.db, query);
  });

  app.get(
    '/customers/:id/payment-methods',
    { preHandler: requireStaff('customers.read') },
    async (request) => {
      const { id } = parse(idParams, request.params);
      await assertCustomerExists(app.deps.db, id);
      return { items: await listSavedMethods(app.deps.db, id) };
    },
  );

  /** The customer asked us to remove their card (e.g. on the cancellation form). */
  app.delete(
    '/customers/:id/payment-methods/:methodId',
    { preHandler: requireStaff('customers.write') },
    async (request) => {
      const { id, methodId } = parse(customerMethodParams, request.params);
      await assertCustomerExists(app.deps.db, id);
      await removeSavedMethod(app.deps, request, id, methodId);
      return { ok: true };
    },
  );

  /** The customer called to turn autopay off. Turning it on needs the customer's own authorization in the app. */
  app.post(
    '/customers/:id/autopay',
    { preHandler: requireStaff('customers.write') },
    async (request) => {
      const { id } = parse(idParams, request.params);
      const body = parse(teamAutopaySchema, request.body ?? {});
      await assertCustomerExists(app.deps.db, id);
      return { items: await setAutopay(app.deps.db, request, id, body, null) };
    },
  );
};
