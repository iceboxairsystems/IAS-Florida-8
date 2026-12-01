/**
 * Customer app: see memberships, join Deep Freeze, cancel with one tap,
 * change the card that pays it. Scoped to the signed-in customer.
 */
import type { FastifyPluginAsync } from 'fastify';
import {
  idParams,
  membershipPaymentMethodSchema,
  portalCancelMembershipSchema,
  portalDeepFreezeSignupSchema,
} from '@ias/shared';
import { conflict } from '../../lib/errors';
import { parse } from '../../lib/validate';
import { assertPortalApprover, portalOf, requirePortal } from '../../plugins/auth';
import {
  cancelMembership,
  cancelReasonText,
  changeMembershipPaymentMethod,
  signUpDeepFreeze,
} from './billing';
import { toMembershipDto } from './dto';
import { getCustomerMembership, listCustomerMemberships, loadView } from './service';

export const membershipsPortalRoutes: FastifyPluginAsync = async (app) => {
  const guard = { preHandler: requirePortal() };

  app.get('/memberships', guard, async (request) => {
    const views = await listCustomerMemberships(app.deps.db, portalOf(request).customerId);
    return { items: views.map(toMembershipDto) };
  });

  app.get('/memberships/:id', guard, async (request) => {
    const { id } = parse(idParams, request.params);
    const row = await getCustomerMembership(app.deps.db, portalOf(request).customerId, id);
    return toMembershipDto(await loadView(app.deps.db, row));
  });

  app.post('/memberships/deep-freeze', guard, async (request, reply) => {
    // Signing the membership agreement commits the account to monthly charges.
    assertPortalApprover(request);
    const body = parse(portalDeepFreezeSignupSchema, request.body ?? {});
    const me = portalOf(request);
    const row = await signUpDeepFreeze(app.deps, request, {
      customerId: me.customerId,
      propertyId: body.propertyId,
      paymentMethodId: body.paymentMethodId,
      portalUserId: me.id,
      staffId: null,
    });
    return reply.status(201).send(toMembershipDto(await loadView(app.deps.db, row)));
  });

  /** One tap: ends at the end of the paid period (at once while the first charge hasn't run). */
  app.post('/memberships/:id/cancel', guard, async (request) => {
    assertPortalApprover(request);
    const { id } = parse(idParams, request.params);
    const body = parse(portalCancelMembershipSchema, request.body ?? {});
    const row = await getCustomerMembership(app.deps.db, portalOf(request).customerId, id);
    if (row.plan === 'glacier') {
      throw conflict(
        'Commercial agreements are changed through our office. Please call us and we will help you.',
      );
    }
    if (row.status === 'canceled') throw conflict('This membership is already canceled');
    const updated = row.cancelAtPeriodEnd
      ? row
      : await cancelMembership(app.deps, request, row, {
          mode: 'period_end',
          reason: cancelReasonText(body.reason, body.comment),
        });
    return toMembershipDto(await loadView(app.deps.db, updated));
  });

  app.put('/memberships/:id/payment-method', guard, async (request) => {
    assertPortalApprover(request);
    const { id } = parse(idParams, request.params);
    const body = parse(membershipPaymentMethodSchema, request.body ?? {});
    const row = await getCustomerMembership(app.deps.db, portalOf(request).customerId, id);
    const updated = await changeMembershipPaymentMethod(
      app.deps,
      request,
      row,
      body.paymentMethodId,
    );
    return toMembershipDto(await loadView(app.deps.db, updated));
  });
};
