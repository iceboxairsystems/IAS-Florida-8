/**
 * GET /business-info  public: customer-facing prices and hours (Deep Freeze
 * price, diagnostic and after-hours fees, office and emergency hours) so the
 * client app never hard-codes them. Nothing internal is exposed.
 */
import type { FastifyPluginAsync } from 'fastify';
import type { PublicBusinessInfoDto } from '@ias/shared';
import { getSettings } from '../../lib/settings';
import { COMPANY } from '../notifications/company';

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
      deepFreezeExtraSystemMonthlyCents: s.deepFreezeExtraSystemMonthlyCents,
      deepFreezeVisitsPerYear: s.deepFreezeVisitsPerYear,
      estimateValidityDays: s.estimateValidityDays,
      officeHours: s.officeHours,
      regularHours: s.regularHours,
      holidays: s.holidays,
      emergencyDispatchFrom: s.emergencyDispatchFrom,
      emergencyDispatchUntil: s.emergencyDispatchUntil,
      phone: COMPANY.phoneE164,
      phoneDisplay: COMPANY.phone,
      email: COMPANY.replyToEmail,
      // The demo switch is refused outside development/test, so this is false wherever customers are real.
      signInWithoutCode: app.deps.config.DEMO_SIGN_IN_WITHOUT_CODE,
    };
  });
};
