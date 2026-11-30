/** Portal routes: the customer's phones registered for push notifications. */
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { registerPushDeviceSchema } from '@ias/shared';
import { parse } from '../../lib/validate';
import { portalOf, requirePortal } from '../../plugins/auth';
import { toPushDeviceDto } from './dto';
import { registerPushDevice, unregisterPushDevice } from './push-devices';

const tokenParams = z.object({ token: z.string().min(1).max(4096) });

export const notificationsPortalRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;

  app.post('/push-devices', { preHandler: requirePortal() }, async (request, reply) => {
    const input = parse(registerPushDeviceSchema, request.body);
    const row = await registerPushDevice(db, { type: 'portal', id: portalOf(request).id }, input);
    return reply.status(201).send(toPushDeviceDto(row));
  });

  app.delete('/push-devices/:token', { preHandler: requirePortal() }, async (request, reply) => {
    const { token } = parse(tokenParams, request.params);
    await unregisterPushDevice(db, { type: 'portal', id: portalOf(request).id }, token);
    return reply.status(204).send();
  });
};
