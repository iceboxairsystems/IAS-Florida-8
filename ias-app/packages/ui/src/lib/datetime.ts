/**
 * Date helpers for the UI. Everything is shown in the business time zone
 * (America/New_York) regardless of the device's zone, because jobs happen
 * in Miami.
 */

export const BUSINESS_TIME_ZONE = 'America/New_York';

export type DateLike = Date | string | number;

/**
 * Normalizes a date. A bare calendar date ("2019-05-14") is anchored at 12:00 UTC so it
 * shows as that same day in Miami (new Date("2019-05-14") would be May 13, 7 PM there).
 */
export function toDate(value: DateLike): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return calendarDate(value);
  return new Date(value);
}

export interface ZonedParts {
  /** YYYY-MM-DD in the zone. */
  date: string;
  year: number;
  month: number;
  day: number;
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
  /** Minutes since local midnight. */
  minutes: number;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const partsFormatters = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock parts of an instant in `timeZone` (DST-safe through Intl). */
export function zonedParts(value: DateLike, timeZone = BUSINESS_TIME_ZONE): ZonedParts {
  let fmt = partsFormatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    partsFormatters.set(timeZone, fmt);
  }
  const parts = fmt.formatToParts(toDate(value));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '0';
  const year = Number(get('year'));
  const month = Number(get('month'));
  const day = Number(get('day'));
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    year,
    month,
    day,
    weekday: WEEKDAYS[get('weekday')] ?? 0,
    minutes: (Number(get('hour')) % 24) * 60 + Number(get('minute')),
  };
}

/** "YYYY-MM-DD" → Date at 12:00 UTC (a safe anchor for calendar math and labels). */
export function calendarDate(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12));
}

/** Adds days to a "YYYY-MM-DD" string. */
export function addDays(ymd: string, days: number): string {
  const d = calendarDate(ymd);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The 7 calendar days ("YYYY-MM-DD") of the week containing `value` in the business zone. */
export function weekDays(value: DateLike, weekStartsOn: 0 | 1 = 0, timeZone = BUSINESS_TIME_ZONE): string[] {
  const { date, weekday } = zonedParts(value, timeZone);
  const offset = (weekday - weekStartsOn + 7) % 7;
  const start = addDays(date, -offset);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** "HH:MM" → minutes since midnight (null when invalid). */
export function clockToMinutes(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59) return null;
  return h * 60 + min;
}

export function minutesToClock(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

interface ClockBits {
  hm: string;
  period: string;
}

const clockFormatters = new Map<string, Intl.DateTimeFormat>();
function clockBits(minutes: number, locale: string): ClockBits {
  let fmt = clockFormatters.get(locale);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', hour: 'numeric', minute: '2-digit', hour12: true });
    clockFormatters.set(locale, fmt);
  }
  const d = new Date(Date.UTC(2000, 0, 1, Math.floor(minutes / 60) % 24, minutes % 60));
  const parts = fmt.formatToParts(d);
  const hour = parts.find((p) => p.type === 'hour')?.value ?? '';
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const period = parts.find((p) => p.type === 'dayPeriod')?.value ?? '';
  return { hm: minute === '00' ? hour : `${hour}:${minute}`, period };
}

/** 480 → "8 AM", 510 → "8:30 AM" (locale aware: "8 a. m."). */
export function formatClock(minutes: number, locale = 'en-US'): string {
  const { hm, period } = clockBits(minutes, locale);
  return period ? `${hm} ${period}` : hm;
}

/** 480, 600 → "8–10 AM"; 660, 780 → "11 AM–1 PM". */
export function formatClockRange(startMinutes: number, endMinutes: number, locale = 'en-US'): string {
  const a = clockBits(startMinutes, locale);
  const b = clockBits(endMinutes, locale);
  if (a.period === b.period) return `${a.hm}–${b.hm}${b.period ? ` ${b.period}` : ''}`;
  return `${a.hm} ${a.period}–${b.hm} ${b.period}`;
}

/** Same calendar day in the business zone. */
export function isSameZonedDay(a: DateLike, b: DateLike, timeZone = BUSINESS_TIME_ZONE): boolean {
  return zonedParts(a, timeZone).date === zonedParts(b, timeZone).date;
}
