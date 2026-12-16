/**
 * Calendar math for memberships, on local dates (YYYY-MM-DD) in the business
 * time zone: first Deep Freeze charge after the cancellation period, and the
 * maintenance visit schedule.
 */
import {
  DEEP_FREEZE_CANCELLATION_BUSINESS_DAYS,
  DEEP_FREEZE_FIRST_VISIT_AFTER_PAYMENTS,
  toLocal,
  type BusinessSettings,
  type MembershipPlan,
} from '@ias/shared';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Local time of day the first Deep Freeze charge runs (minutes after midnight): 10:00 AM. */
export const FIRST_CHARGE_LOCAL_MINUTES = 10 * 60;

function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y!, m!, d!];
}

function format(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function localDate(instant: Date, timeZone: string): string {
  return toLocal(instant, timeZone).date;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = parts(date);
  const t = new Date(Date.UTC(y, m - 1, d) + days * DAY_MS);
  return format(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** Adds calendar months, clamping to the end of shorter months (Jan 31 + 1 month = Feb 28). */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = parts(date);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return format(year, month, Math.min(d, lastDay));
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekdayOf(date: string): number {
  const [y, m, d] = parts(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** A business day is a day with regular hours (Mon–Fri) that isn't a holiday. */
export function isBusinessDay(
  date: string,
  settings: Pick<BusinessSettings, 'regularHours' | 'holidays'>,
): boolean {
  return settings.regularHours[weekdayOf(date)] != null && !settings.holidays.includes(date);
}

/** The instant of a local wall-clock time in `timeZone` (DST-safe for daytime hours). */
export function localDateTimeToUtc(date: string, minutes: number, timeZone: string): Date {
  const [y, m, d] = parts(date);
  const guess = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  const local = toLocal(new Date(guess), timeZone);
  const [ly, lm, ld] = parts(local.date);
  const offset =
    Date.UTC(ly, lm - 1, ld, Math.floor(local.minutes / 60), local.minutes % 60) - guess;
  return new Date(guess - offset);
}

/**
 * When the first Deep Freeze charge runs: the fourth business day after the
 * sign-up date (after the three-business-day cancellation period), at 10 AM.
 */
export function deepFreezeFirstChargeAt(
  signedAt: Date,
  settings: Pick<BusinessSettings, 'regularHours' | 'holidays' | 'timezone'>,
): Date {
  let date = localDate(signedAt, settings.timezone);
  let businessDays = 0;
  // Bounded so a misconfigured calendar (no business days) can't loop forever.
  for (let i = 0; i < 60 && businessDays < DEEP_FREEZE_CANCELLATION_BUSINESS_DAYS + 1; i++) {
    date = addDays(date, 1);
    if (isBusinessDay(date, settings)) businessDays += 1;
  }
  return localDateTimeToUtc(date, FIRST_CHARGE_LOCAL_MINUTES, settings.timezone);
}

/** Months between visits: 12 / visitsPerYear (2 -> every 6 months, 4 -> quarterly). */
export function visitIntervalMonths(visitsPerYear: number): number {
  if (visitsPerYear <= 0) return 12;
  return 12 % visitsPerYear === 0
    ? 12 / visitsPerYear
    : Math.max(1, Math.floor(12 / visitsPerYear));
}

/**
 * First visit due date. Deep Freeze: after the third monthly payment (start +
 * 2 months). Glacier: one interval after the agreement starts.
 */
export function firstVisitDue(
  plan: MembershipPlan,
  startDate: string,
  visitsPerYear: number,
): string {
  if (plan === 'deep_freeze')
    return addMonths(startDate, DEEP_FREEZE_FIRST_VISIT_AFTER_PAYMENTS - 1);
  return addMonths(startDate, visitIntervalMonths(visitsPerYear));
}

/** Visits are kept scheduled this far ahead (rolling). */
export const VISIT_HORIZON_MONTHS = 12;

const AVERAGE_MONTH_DAYS = 365.25 / 12;

/** Whole days from `a` to `b` (negative when `b` is earlier). */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / DAY_MS);
}

/**
 * True when an existing visit falls within half an interval of the cadence
 * date `due`: that visit counts as the period's visit (it was moved, done early
 * or added by hand), so the cadence date would be a near-duplicate.
 */
export function coveredByExisting(due: string, existing: readonly string[], intervalMonths: number): boolean {
  const halfIntervalDays = (intervalMonths * AVERAGE_MONTH_DAYS) / 2;
  return existing.some((e) => Math.abs(daysBetween(due, e)) < halfIntervalDays);
}

/**
 * Due dates to add so the schedule covers the horizon. The series is anchored
 * on `anchor` (the first visit of the membership) every `interval` months. A
 * cadence date is skipped when any existing visit, open or completed, is within
 * half an interval of it (see `coveredByExisting`); dates before today are never
 * added. Gaps in the cadence are filled, so a plan with four visits a year gets
 * four visits a year even after a visit was moved or added by hand.
 */
export function nextVisitDates(options: {
  anchor: string;
  existing: readonly string[];
  today: string;
  intervalMonths: number;
  horizon: string;
}): string[] {
  const out: string[] = [];
  for (let k = 0; k < 240; k++) {
    const due = addMonths(options.anchor, k * options.intervalMonths);
    if (due > options.horizon) break;
    if (due < options.today) continue;
    if (coveredByExisting(due, options.existing, options.intervalMonths)) continue;
    out.push(due);
  }
  return out;
}
