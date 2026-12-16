/**
 * Staff app: membership list and details, sign a customer up for Deep Freeze,
 * enter Glacier agreements, cancel, and the "maintenance due" work list.
 */
import type { FastifyPluginAsync } from 'fastify';
import {
  can,
  glacierCreateSchema,
  glacierUpdateSchema,
  idParams,
  maintenanceDueQuerySchema,
  membershipListQuerySchema,
  teamCancelMembershipSchema,
  teamDeepFreezeSignupSchema,
} from '@ias/shared';
import { forbidden } from '../../lib/errors';
import { parse } from '../../lib/validate';
import { requireStaff, staffOf } from '../../plugins/auth';
import { cancelMembership, createGlacier, signUpDeepFreeze, updateGlacier } from './billing';
import {
  getMembershipRow,
  listTeamMemberships,
  maintenanceDue,
  teamMembershipDto,
} from './service';

export const membershipsTeamRoutes: FastifyPluginAsync = async (app) => {
  const read = { preHandler: requireStaff('customers.read') };
  const manage = { preHandler: requireStaff('memberships.manage') };
  /** Re-pricing an agreement or ending a membership: owner only. */
  const terms = { preHandler: requireStaff('memberships.manage', 'memberships.terms') };

  app.get('/memberships', read, async (request) => {
    const query = parse(membershipListQuerySchema, request.query);
    return listTeamMemberships(app.deps.db, query);
  });

  /** Visits due in the next `days` days (and overdue ones) that have no job yet. */
  app.get('/memberships/maintenance-due', read, async (request) => {
    const query = parse(maintenanceDueQuerySchema, request.query);
    return { items: await maintenanceDue(app.deps.db, query.days) };
  });

  app.get('/memberships/:id', read, async (request) => {
    const { id } = parse(idParams, request.params);
    return teamMembershipDto(app.deps.db, await getMembershipRow(app.deps.db, id));
  });

  app.post('/memberships/deep-freeze', manage, async (request, reply) => {
    const body = parse(teamDeepFreezeSignupSchema, request.body ?? {});
    const row = await signUpDeepFreeze(app.deps, request, {
      customerId: body.customerId,
      propertyId: body.propertyId,
      paymentMethodId: body.paymentMethodId,
      portalUserId: null,
      staffId: staffOf(request).id,
    });
    return reply.status(201).send(await teamMembershipDto(app.deps.db, row));
  });

  app.post('/memberships/glacier', manage, async (request, reply) => {
    const body = parse(glacierCreateSchema, request.body ?? {});
    const row = await createGlacier(app.deps.db, request, body, staffOf(request).id);
    return reply.status(201).send(await teamMembershipDto(app.deps.db, row));
  });

  app.patch('/memberships/:id', manage, async (request) => {
    const { id } = parse(idParams, request.params);
    const body = parse(glacierUpdateSchema, request.body ?? {});
    if ((body.priceCents !== undefined || body.billingInterval !== undefined) && !can(staffOf(request).role, 'memberships.terms')) {
      throw forbidden('Only the owner can change the price or billing of an agreement');
    }
    const row = await updateGlacier(
      app.deps.db,
      request,
      await getMembershipRow(app.deps.db, id),
      body,
    );
    return teamMembershipDto(app.deps.db, row);
  });

  app.post('/memberships/:id/cancel', terms, async (request) => {
    const { id } = parse(idParams, request.params);
    const body = parse(teamCancelMembershipSchema, request.body ?? {});
    const row = await cancelMembership(app.deps, request, await getMembershipRow(app.deps.db, id), {
      mode: body.mode,
      reason: body.reason || null,
    });
    return teamMembershipDto(app.deps.db, row);
  });
};
