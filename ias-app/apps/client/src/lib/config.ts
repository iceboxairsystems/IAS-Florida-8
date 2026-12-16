/**
 * Company facts shown in the app. Phone and email match the website
 * (iasflorida.com, every page footer). Prices, fees and hours come from the
 * API through useBusiness() (src/api/business.ts).
 */
export const COMPANY = {
  name: 'IAS Florida',
  legalName: 'IAS Florida LLC',
  /** Dispatch line, open 24/7 (E.164). */
  phone: '+17863727744',
  email: 'jobs@iasflorida.com',
  website: 'https://iasflorida.com',
} as const;

/**
 * Deep Freeze add-on for each additional system at the same address, as
 * published on iasflorida.com/plans. Not a business setting yet (GET
 * /business-info has no field for it), so it lives here until it does.
 */
export const DEEP_FREEZE_EXTRA_SYSTEM_MONTHLY_CENTS = 2500;

export const LINKS = {
  terms: 'https://iasflorida.com/terms.html',
  privacy: 'https://iasflorida.com/privacy.html',
  plans: 'https://iasflorida.com/plans.html',
  /** Terms §6 (memberships) and §15 (communications). */
  membershipTerms: 'https://iasflorida.com/terms.html#t6',
  communicationsTerms: 'https://iasflorida.com/terms.html#t15',
  paymentTerms: 'https://iasflorida.com/terms.html#t5',
} as const;


export const telHref = (e164: string = COMPANY.phone): string => `tel:${e164.replace(/[^\d+]/g, '')}`;
