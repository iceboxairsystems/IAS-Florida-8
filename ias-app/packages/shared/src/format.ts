import type { Language } from './enums';

const LOCALES: Record<Language, string> = { en: 'en-US', es: 'es-US' };

/** Formats integer cents as US dollars, e.g. 10593 -> "$105.93". */
export function formatMoney(cents: number, language: Language = 'en'): string {
  return new Intl.NumberFormat(LOCALES[language], { style: 'currency', currency: 'USD' }).format(cents / 100);
}

/**
 * Parses money typed by a person into cents, in US or Spanish style, with one
 * unambiguous rule: the last "," or "." is the decimal separator when exactly
 * one or two digits follow it; a separator followed by exactly three digits
 * groups thousands. So "105.93", "$1,050", "1050.5", "89,99" ($89.99),
 * "1,50" ($1.50), "1.250,00" and "1,250.00" (both $1,250.00) all work, and
 * "1,250" is one thousand two hundred fifty dollars. Returns null when the
 * text is not an amount (letters, negative numbers, three decimals, broken
 * grouping such as "1,25,00").
 */
export function parseMoneyToCents(input: string): number | null {
  const cleaned = input.replace(/[$\s]/g, '');
  if (!/^\d[\d.,]*$/.test(cleaned)) return null;
  const lastSeparator = Math.max(cleaned.lastIndexOf(','), cleaned.lastIndexOf('.'));
  if (lastSeparator < 0) return Number(cleaned) * 100;
  const tail = cleaned.slice(lastSeparator + 1);
  if (tail.length === 1 || tail.length === 2) {
    const whole = digitsOfGroupedNumber(cleaned.slice(0, lastSeparator));
    if (whole === null) return null;
    return Number(whole) * 100 + Number(tail.padEnd(2, '0'));
  }
  const whole = digitsOfGroupedNumber(cleaned);
  return whole === null ? null : Number(whole) * 100;
}

/** "1.250" / "1,250,000" → "1250" / "1250000"; null unless every separator groups exactly three digits. */
function digitsOfGroupedNumber(text: string): string | null {
  if (text === '') return null;
  const groups = text.split(/[.,]/);
  if (groups.length === 1) return /^\d+$/.test(text) ? text : null;
  const [first, ...rest] = groups;
  if (!/^\d{1,3}$/.test(first ?? '') || rest.some((g) => !/^\d{3}$/.test(g))) return null;
  return groups.join('');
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
