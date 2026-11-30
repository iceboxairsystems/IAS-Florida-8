/**
 * Business identity used in every message (sender identification is required
 * for text messages). Verified against the public website (iasflorida.com).
 */
export const COMPANY = {
  name: 'IAS Florida',
  legalName: 'IAS Florida LLC',
  phoneE164: '+17863727744',
  phone: '(786) 372-7744',
  website: 'iasflorida.com',
  websiteUrl: 'https://iasflorida.com',
  /** Replies to automatic emails go to the office inbox. */
  replyToEmail: 'jobs@iasflorida.com',
  city: 'Miami, FL',
} as const;

/** Values for the global placeholders available in every template. */
export function globalTemplateVars(): Record<string, string> {
  return { companyName: COMPANY.name, companyPhone: COMPANY.phone, companyWebsite: COMPANY.website };
}
