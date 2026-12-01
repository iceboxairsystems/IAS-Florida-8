/**
 * Local calendar dates (business time zone) <-> UTC instants, for report
 * ranges and date filters. "2026-12-01" in America/New_York starts at
 * 2026-12-01T05:00:00Z.
 */
import { toLocal } from '@ias/shared';

const DAY_MS = 24 * 60 * 60 * 1000;

function parseDate(date: string): { y: number; m: number; d: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`Invalid date "${date}"`);
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

/** The UTC instant when `date` (YYYY-MM-DD) starts in `timeZone`. Handles DST. */
export function startOfLocalDay(date: string, timeZone: string): Date {
  const { y, m, d } = parseDate(date);
  const target = Date.UTC(y, m - 1, d);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const local = toLocal(new Date(guess), timeZone);
    const { y: ly, m: lm, d: ld } = parseDate(local.date);
    const localAsUtc = Date.UTC(ly, lm - 1, ld) + local.minutes * 60_000;
    const offset = localAsUtc - guess;
    const next = target - offset;
    if (next === guess) break;
    guess = next;
  }
  return new Date(guess);
}

/** YYYY-MM-DD plus `days`. */
export function addDays(date: string, days: number): string {
  const { y, m, d } = parseDate(date);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Today's local date in `timeZone`. */
export function localToday(timeZone: string, now: Date = new Date()): string {
  return toLocal(now, timeZone).date;
}

export interface UtcRange {
  from: string;
  to: string;
  /** Inclusive start. */
  start: Date;
  /** Exclusive end (start of the day after `to`). */
  end: Date;
}

/** Inclusive local date range -> [start, end) in UTC. Defaults: this month so far. */
export function localRange(
  timeZone: string,
  from?: string,
  to?: string,
  now: Date = new Date(),
): UtcRange {
  const today = localToday(timeZone, now);
  const rangeFrom = from ?? `${(to ?? today).slice(0, 7)}-01`;
  const rangeTo = to ?? today;
  return {
    from: rangeFrom,
    to: rangeTo,
    start: startOfLocalDay(rangeFrom, timeZone),
    end: startOfLocalDay(addDays(rangeTo, 1), timeZone),
  };
}

/** Whole days between two instants (b - a), floored. */
export function daysBetween(a: Date, b: Date): number {
  return Math.floor((b.getTime() - a.getTime()) / DAY_MS);
}
