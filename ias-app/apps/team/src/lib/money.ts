/**
 * Small money and aging helpers for the office screens (pure, unit-tested).
 */
import type { InvoiceSummaryDto } from '@ias/shared';
import { daysBetween, localDate } from './time';

export const AGING_BUCKETS = ['current', '1_30', '31_60', '61_90', '90_plus'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

/** Whole days an invoice is past its due date on `today` (0 when not due yet or no due date). */
export function daysOverdue(dueAt: string | null, today: string): number {
  if (!dueAt) return 0;
  return Math.max(0, daysBetween(localDate(dueAt), today));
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
  invoices: Pick<InvoiceSummaryDto, 'dueAt' | 'balanceCents' | 'status'>[],
  today: string,
): Record<AgingBucket, { count: number; balanceCents: number }> {
  const out = Object.fromEntries(AGING_BUCKETS.map((b) => [b, { count: 0, balanceCents: 0 }])) as Record<
    AgingBucket,
    { count: number; balanceCents: number }
  >;
  for (const invoice of invoices) {
    if (invoice.status !== 'open' && invoice.status !== 'partially_paid') continue;
    if (invoice.balanceCents <= 0) continue;
    const bucket = agingBucket(daysOverdue(invoice.dueAt, today));
    out[bucket].count += 1;
    out[bucket].balanceCents += invoice.balanceCents;
  }
  return out;
}

/** "12.5" or "$1,050" → cents; null when invalid. Accepts a comma as decimal separator (es). */
export function parseCentsInput(value: string): number | null {
  const cleaned = value.trim().replace(/[$\s]/g, '');
  if (!cleaned) return null;
  const normalized = /^\d+,\d{1,2}$/.test(cleaned) ? cleaned.replace(',', '.') : cleaned.replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ''] = normalized.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** Cents → plain editable text ("1050.5" style, two decimals): 105000 → "1050.00". */
export function centsToInput(cents: number | null | undefined): string {
  if (cents == null) return '';
  return (cents / 100).toFixed(2);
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
