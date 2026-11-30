import type { Language } from './enums';

const LOCALES: Record<Language, string> = { en: 'en-US', es: 'es-US' };

/** Formats integer cents as US dollars, e.g. 10593 -> "$105.93". */
export function formatMoney(cents: number, language: Language = 'en'): string {
  return new Intl.NumberFormat(LOCALES[language], { style: 'currency', currency: 'USD' }).format(cents / 100);
}

/** Parses "105.93", "$1,050" or "1050.5" into cents. Returns null when invalid. */
export function parseMoneyToCents(input: string): number | null {
  const cleaned = input.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ''] = cleaned.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/**
 * Normalizes a US phone number to E.164 (+13055551234). Returns null when it
 * isn't a valid 10-digit North American number.
 */
export function normalizeUsPhone(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(national)) return null;
  return `+1${national}`;
}

/** +13055551234 -> (305) 555-1234 */
export function formatUsPhone(e164: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}

/** Normalizes an email for lookups: trimmed and lower-cased. */
export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase();
}
