/**
 * GET /business-info  public: customer-facing prices and hours (Deep Freeze
 * price, diagnostic and after-hours fees, office and emergency hours) so the
 * client app never hard-codes them. Nothing internal is exposed.
 */
import type { FastifyPluginAsync } from 'fastify';
import type { PublicBusinessInfoDto } from '@ias/shared';
import { getSettings } from '../../lib/settings';

export const settingsPublicRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;

  app.get('/business-info', async (_request, reply): Promise<PublicBusinessInfoDto> => {
    const s = await getSettings(db);
    reply.header('Cache-Control', 'public, max-age=300');
    return {
      timezone: s.timezone,
      salesTaxRateBps: s.salesTaxRateBps,
      diagnosticFeeCents: s.diagnosticFeeCents,
      diagnosticFeeTaxable: s.diagnosticFeeTaxable,
      afterHoursFeeCents: s.afterHoursFeeCents,
      memberRepairDiscountBps: s.memberRepairDiscountBps,
      memberAfterHoursWaiverAfterDays: s.memberAfterHoursWaiverAfterDays,
      deepFreezeMonthlyCents: s.deepFreezeMonthlyCents,
      deepFreezeVisitsPerYear: s.deepFreezeVisitsPerYear,
      estimateValidityDays: s.estimateValidityDays,
      officeHours: s.officeHours,
      regularHours: s.regularHours,
      emergencyDispatchFrom: s.emergencyDispatchFrom,
      emergencyDispatchUntil: s.emergencyDispatchUntil,
    };
  });
};
