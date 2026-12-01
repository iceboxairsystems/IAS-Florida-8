/**
 * Customer-facing prices and hours (Deep Freeze price, fees, office and
 * emergency hours) from GET /api/v1/business-info, so the owner's changes in
 * Settings show up here. Until it loads, the shared defaults are used.
 */
import { useQuery } from '@tanstack/react-query';
import { DEFAULT_SETTINGS, type PublicBusinessInfoDto } from '@ias/shared';
import { api } from '../lib/api';

export const BUSINESS_DEFAULTS: PublicBusinessInfoDto = {
  timezone: DEFAULT_SETTINGS.timezone,
  salesTaxRateBps: DEFAULT_SETTINGS.salesTaxRateBps,
  diagnosticFeeCents: DEFAULT_SETTINGS.diagnosticFeeCents,
  diagnosticFeeTaxable: DEFAULT_SETTINGS.diagnosticFeeTaxable,
  afterHoursFeeCents: DEFAULT_SETTINGS.afterHoursFeeCents,
  memberRepairDiscountBps: DEFAULT_SETTINGS.memberRepairDiscountBps,
  memberAfterHoursWaiverAfterDays: DEFAULT_SETTINGS.memberAfterHoursWaiverAfterDays,
  deepFreezeMonthlyCents: DEFAULT_SETTINGS.deepFreezeMonthlyCents,
  deepFreezeVisitsPerYear: DEFAULT_SETTINGS.deepFreezeVisitsPerYear,
  estimateValidityDays: DEFAULT_SETTINGS.estimateValidityDays,
  officeHours: DEFAULT_SETTINGS.officeHours,
  regularHours: DEFAULT_SETTINGS.regularHours,
  emergencyDispatchFrom: DEFAULT_SETTINGS.emergencyDispatchFrom,
  emergencyDispatchUntil: DEFAULT_SETTINGS.emergencyDispatchUntil,
};

export function useBusiness(): PublicBusinessInfoDto {
  const { data } = useQuery({
    queryKey: ['business-info'],
    queryFn: () => api.get<PublicBusinessInfoDto>('/business-info'),
    staleTime: 10 * 60_000,
  });
  return data ?? BUSINESS_DEFAULTS;
}
