/**
 * Company facts shown in the app. Phone and email match the website
 * (iasflorida.com, every page footer). Prices and fees come from the API when
 * it exposes them; otherwise from the shared defaults, which are the values
 * the API starts with (packages/shared/src/settings.ts).
 */
import { DEFAULT_SETTINGS } from '@ias/shared';

export const COMPANY = {
  name: 'IAS Florida',
  legalName: 'IAS Florida LLC',
  /** Dispatch line, open 24/7 (E.164). */
  phone: '+17863727744',
  email: 'jobs@iasflorida.com',
  website: 'https://iasflorida.com',
} as const;

export const LINKS = {
  terms: 'https://iasflorida.com/terms.html',
  privacy: 'https://iasflorida.com/privacy.html',
  plans: 'https://iasflorida.com/plans.html',
  /** Terms §6 (memberships) and §15 (communications). */
  membershipTerms: 'https://iasflorida.com/terms.html#t6',
  communicationsTerms: 'https://iasflorida.com/terms.html#t15',
  paymentTerms: 'https://iasflorida.com/terms.html#t5',
} as const;

/** Business rules the client app explains to customers (no portal settings endpoint yet). */
export const BUSINESS = {
  deepFreezeMonthlyCents: DEFAULT_SETTINGS.deepFreezeMonthlyCents,
  deepFreezeVisitsPerYear: DEFAULT_SETTINGS.deepFreezeVisitsPerYear,
  memberRepairDiscountBps: DEFAULT_SETTINGS.memberRepairDiscountBps,
  memberAfterHoursWaiverAfterDays: DEFAULT_SETTINGS.memberAfterHoursWaiverAfterDays,
  diagnosticFeeCents: DEFAULT_SETTINGS.diagnosticFeeCents,
  afterHoursFeeCents: DEFAULT_SETTINGS.afterHoursFeeCents,
  emergencyDispatchUntil: DEFAULT_SETTINGS.emergencyDispatchUntil,
} as const;

export const telHref = (e164: string = COMPANY.phone): string => `tel:${e164.replace(/[^\d+]/g, '')}`;
