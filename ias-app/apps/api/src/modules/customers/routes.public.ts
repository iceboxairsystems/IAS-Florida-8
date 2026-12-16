/**
 * Public customers routes (/api/v1, no session).
 *
 * GET /qr/:token/landing: the links a scanned sticker offers before sign-in,
 * so a technician who scanned it with the phone camera can jump to IAS Team.
 * Pure string work: it never touches the database, so it says nothing about
 * whether a code exists (that is what the signed-in lookups are for).
 */
import type { FastifyPluginAsync } from 'fastify';
import { normalizeQrToken, qrTokenParams, type QrLandingDto } from '@ias/shared';
import { notFound } from '../../lib/errors';
import { equipmentQrStaffUrl } from '../../lib/qr';
import { parse } from '../../lib/validate';

export const customersPublicRoutes: FastifyPluginAsync = async (app) => {
  app.get('/qr/:token/landing', async (request, reply): Promise<QrLandingDto> => {
    const { token: raw } = parse(qrTokenParams, request.params);
    const token = normalizeQrToken(raw);
    if (!token) throw notFound('Equipment');
    reply.header('Cache-Control', 'public, max-age=300');
    return { token, staffUrl: equipmentQrStaffUrl(token) };
  });
};
