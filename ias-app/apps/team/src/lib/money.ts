/**
 * Small money and aging helpers for the office screens (pure, unit-tested).
 */
import { parseMoneyToCents, type InvoiceSummaryDto } from '@ias/shared';

export const AGING_BUCKETS = ['current', '1_30', '31_60', '61_90', '90_plus'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

/**
 * What the aging helpers need from an invoice: the API's own verdict. `daysOverdue` is counted
 * by the API in business-time-zone calendar days (overdue from the day after the due date, no
 * grace), and `overdue` is true exactly when it is above zero, so a badge and a day count never
 * disagree and the app never computes dates itself.
 */
export type OverdueInfo = Pick<InvoiceSummaryDto, 'overdue' | 'daysOverdue'>;

/** Whole days an invoice is past due per the API: 0 until it calls the invoice overdue, then at least 1. */
export function daysOverdue(invoice: OverdueInfo): number {
  if (!invoice.overdue) return 0;
  return Math.max(1, Math.round(invoice.daysOverdue));
}

export function agingBucket(days: number): AgingBucket {
  if (days <= 0) return 'current';
  if (days <= 30) return '1_30';
  if (days <= 60) return '31_60';
  if (days <= 90) return '61_90';
  return '90_plus';
}

/** Unpaid balance per aging bucket. */
export function agingSummary(
  invoices: (OverdueInfo & Pick<InvoiceSummaryDto, 'balanceCents' | 'status'>)[],
): Record<AgingBucket, { count: number; balanceCents: number }> {
  const out = Object.fromEntries(AGING_BUCKETS.map((b) => [b, { count: 0, balanceCents: 0 }])) as Record<
    AgingBucket,
    { count: number; balanceCents: number }
  >;
  for (const invoice of invoices) {
    if (invoice.status !== 'open' && invoice.status !== 'partially_paid') continue;
    if (invoice.balanceCents <= 0) continue;
    const bucket = agingBucket(daysOverdue(invoice));
    out[bucket].count += 1;
    out[bucket].balanceCents += invoice.balanceCents;
  }
  return out;
}

/** Amounts above this ($999,999,999.99, nine whole digits) are typos, whatever the parser says. */
const MAX_WHOLE_DIGITS = 9;

/**
 * The ONE parser for money typed by a person in IAS Team (estimate prices and costs,
 * cash/check amounts, refunds, settings, price book, Glacier prices). Always integer cents.
 *
 * The rule is `parseMoneyToCents` from @ias/shared, the same one the API applies to price-book
 * imports, so "89,99" is $89.99 for Spanish-speaking staff and "1,250.00" is $1,250.00 for
 * English-speaking staff: the last separator followed by one or two digits is the decimal mark,
 * followed by exactly three digits it groups thousands ("1.234" and "1,250" are both one
 * thousand and something). This wrapper only forgives a half-typed decimal ("105." and ".5")
 * and refuses more than nine whole digits. Returns null when the text isn't a valid amount.
 */
export function parseCentsInput(value: string): number | null {
  const cleaned = value.trim().replace(/[$\s]/g, '');
  if (!/\d/.test(cleaned)) return null;
  // "105." → "105", ".5" → "0.5": harmless while typing, meaningless to the shared rule.
  const forgiving = cleaned.replace(/^\./, '0.').replace(/\.$/, '');
  if (!forgiving) return null;
  const cents = parseMoneyToCents(forgiving);
  if (cents === null) return null;
  if (String(Math.floor(cents / 100)).length > MAX_WHOLE_DIGITS) return null;
  return cents;
}

/** Cents → plain editable text, two decimals, no float drift: 105000 → "1050.00", -5 → "-0.05"; null → "". */
export function centsToInput(cents: number | null | undefined): string {
  if (cents == null) return '';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export type AmountProblem = 'invalid' | 'zero' | 'over_balance';

/** Checks a typed cash/check amount: a valid number, more than zero and at most the balance. */
export function checkOfflineAmount(
  input: string,
  balanceCents: number,
): { cents: number | null; problem: AmountProblem | null } {
  const cents = parseCentsInput(input);
  if (cents === null) return { cents: null, problem: 'invalid' };
  if (cents <= 0) return { cents, problem: 'zero' };
  if (cents > balanceCents) return { cents, problem: 'over_balance' };
  return { cents, problem: null };
}

/** Basis points → percent text: 700 → "7", 725 → "7.25". */
export function bpsToPercentText(bps: number): string {
  const value = bps / 100;
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0$/, '');
}

/** Percent text → basis points: "7.25" → 725; null when invalid. */
export function percentTextToBps(value: string): number | null {
  const normalized = value.trim().replace(',', '.').replace('%', '');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 100);
}
