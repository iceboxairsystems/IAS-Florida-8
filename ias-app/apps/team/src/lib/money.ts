/**
 * Small money and aging helpers for the office screens (pure, unit-tested).
 */
import type { InvoiceSummaryDto } from '@ias/shared';
import { daysBetween, localDate } from './time';

export const AGING_BUCKETS = ['current', '1_30', '31_60', '61_90', '90_plus'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

/**
 * What the aging helpers need from an invoice. `daysOverdue` is the API's own count (grace
 * included); until every API answer carries it, the list falls back to local dates, but only
 * once the API's `overdue` flag is set, so a badge and a day count never disagree.
 */
export type OverdueInfo = Pick<InvoiceSummaryDto, 'dueAt' | 'overdue'> & { daysOverdue?: number };

/** Whole days an invoice is past due on `today`: 0 until the API calls it overdue, then at least 1. */
export function daysOverdue(invoice: OverdueInfo, today: string): number {
  if (!invoice.overdue || !invoice.dueAt) return 0;
  if (typeof invoice.daysOverdue === 'number') return Math.max(1, Math.round(invoice.daysOverdue));
  return Math.max(1, daysBetween(localDate(invoice.dueAt), today));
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
  today: string,
): Record<AgingBucket, { count: number; balanceCents: number }> {
  const out = Object.fromEntries(AGING_BUCKETS.map((b) => [b, { count: 0, balanceCents: 0 }])) as Record<
    AgingBucket,
    { count: number; balanceCents: number }
  >;
  for (const invoice of invoices) {
    if (invoice.status !== 'open' && invoice.status !== 'partially_paid') continue;
    if (invoice.balanceCents <= 0) continue;
    const bucket = agingBucket(daysOverdue(invoice, today));
    out[bucket].count += 1;
    out[bucket].balanceCents += invoice.balanceCents;
  }
  return out;
}

/**
 * The ONE parser for money typed by a person in IAS Team (estimate prices and costs,
 * cash/check amounts, refunds, settings, price book, Glacier prices). Always integer cents.
 *
 * Accepts both decimal conventions, so "89,99" is $89.99 for Spanish-speaking staff and
 * "1,250.00" is $1,250.00 for English-speaking staff:
 *   "105.93" · "$1,050" · "1,250.00" · "1050.5" · "105." · ".5"  (US)
 *   "89,99" · "12,5" · "1.250,00"                                (decimal comma / European grouping)
 * Rejects letters, negatives, three decimals, ambiguous forms ("1.234", "1,0500") and more than
 * nine whole digits. Returns null when the text isn't a valid amount.
 *
 * TODO(fixer-api merge): replace the body with parseMoneyToCents from @ias/shared once that
 * commit is merged (the API uses it for CSV imports). The only difference in the shared rule:
 * "1.234" reads as $1,234 (grouping) where this one refuses it as ambiguous; adjust the test.
 */
export function parseCentsInput(value: string): number | null {
  const cleaned = value.trim().replace(/[$\s]/g, '');
  if (!cleaned) return null;
  let normalized: string;
  if (/^\d+,\d{1,2}$/.test(cleaned)) {
    // "89,99": a comma followed by one or two digits is a decimal comma.
    normalized = cleaned.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(cleaned)) {
    // "1.250,00": European grouping with a decimal comma.
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (!cleaned.includes(',') || /^\d{1,3}(,\d{3})+(\.\d{0,2})?$/.test(cleaned)) {
    // "1,250.00" / "$1,050": US grouping; "12.5" / "105." / ".5": no grouping at all.
    normalized = cleaned.replace(/,/g, '');
  } else {
    return null;
  }
  const match = /^(\d*)(?:\.(\d{0,2}))?$/.exec(normalized);
  if (!match) return null;
  const [, whole = '', fraction = ''] = match;
  if (!whole && !fraction) return null;
  if (whole.length > 9) return null;
  return Number(whole || '0') * 100 + Number(fraction.padEnd(2, '0'));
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
