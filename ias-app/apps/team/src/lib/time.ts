/**
 * Business-time helpers. Every day and clock time the office picks is Miami
 * time (America/New_York), whatever the device's own time zone is.
 */
import { BUSINESS_TIME_ZONE, addDays, minutesToClock, weekDays, zonedParts, type DateLike } from '@ias/ui';

/** Today's date in Miami, "YYYY-MM-DD". */
export function todayLocal(now: Date = new Date()): string {
  return zonedParts(now).date;
}

/** Local calendar date of an instant, "YYYY-MM-DD". */
export function localDate(value: DateLike): string {
  return zonedParts(value).date;
}

/** Local wall-clock time of an instant, "HH:MM". */
export function localClock(value: DateLike): string {
  return minutesToClock(zonedParts(value).minutes);
}

/**
 * Miami wall-clock date + time → UTC ISO instant ("2026-12-01", "08:00" → "2026-12-01T13:00:00.000Z").
 * Handles daylight-saving changes by correcting the offset twice.
 */
export function zonedToUtc(ymd: string, hhmm: string, timeZone = BUSINESS_TIME_ZONE): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  const target = Date.UTC(y!, m! - 1, d!, hh!, mm!);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(guess, timeZone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, Math.floor(p.minutes / 60), p.minutes % 60);
    const diff = target - shown;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess).toISOString();
}

/** [start of day, start of next day) in Miami as ISO instants. */
export function dayRange(ymd: string): { from: string; to: string } {
  return { from: zonedToUtc(ymd, '00:00'), to: zonedToUtc(addDays(ymd, 1), '00:00') };
}

/** The week (Sunday first) containing a local date: its days and the ISO range. */
export function weekRange(ymd: string): { days: string[]; from: string; to: string } {
  const days = weekDays(zonedToUtc(ymd, '12:00'), 0);
  return { days, from: zonedToUtc(days[0]!, '00:00'), to: zonedToUtc(addDays(days[6]!, 1), '00:00') };
}

/** Morning / afternoon / evening greeting for the local hour. */
export function greetingPeriod(now: Date = new Date()): 'morning' | 'afternoon' | 'evening' {
  const hour = Math.floor(zonedParts(now).minutes / 60);
  if (hour < 12) return 'morning';
  if (hour < 18) return 'afternoon';
  return 'evening';
}

/** Whole days between two local dates (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

/** Adds minutes to an "HH:MM" clock (clamped to the same day). */
export function addMinutesToClock(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  const total = Math.min(23 * 60 + 59, Math.max(0, h! * 60 + m! + minutes));
  return minutesToClock(total);
}
