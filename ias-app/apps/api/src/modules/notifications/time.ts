/**
 * Date helpers for messages: business-time-zone calendar math and the
 * human-readable dates other modules pass as template variables
 * (`windowText`, `dueDate`...). Exported so every module formats the same way.
 */
import { toLocal, type Language } from '@ias/shared';

const LOCALES: Record<Language, string> = { en: 'en-US', es: 'es-US' };

/** Intl uses thin / narrow no-break spaces; messages use plain spaces. */
function plainSpaces(text: string): string {
  return text.replace(/[   ]/g, ' ');
}

/** Adds (or subtracts) whole days to a YYYY-MM-DD calendar date. */
export function addDaysToDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Local wall-clock minus UTC, in milliseconds, for `timeZone` at `instant`. */
function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * The instant at which the clock in `timeZone` shows `date` + `minutes` after
 * midnight (handles daylight saving through Intl).
 */
export function localTimeToInstant(date: string, minutes: number, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const wall = Date.UTC(y, m - 1, d, 0, minutes);
  const first = wall - zoneOffsetMs(new Date(wall), timeZone);
  return new Date(wall - zoneOffsetMs(new Date(first), timeZone));
}

/** Start and end (exclusive) instants of a local calendar day. */
export function localDayRange(date: string, timeZone: string): { start: Date; end: Date } {
  return { start: localTimeToInstant(date, 0, timeZone), end: localTimeToInstant(addDaysToDate(date, 1), 0, timeZone) };
}

/** Arrival window for messages: "Tue, Dec 1, 8:00 – 10:00 AM" / "mar, 1 de dic, 8:00–10:00 a.m.". */
export function formatWindow(start: Date, end: Date | null, language: Language, timeZone: string): string {
  const locale = LOCALES[language];
  const day = new Intl.DateTimeFormat(locale, { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(start);
  const time = new Intl.DateTimeFormat(locale, { timeZone, hour: 'numeric', minute: '2-digit' });
  const sameDay = end !== null && toLocal(start, timeZone).date === toLocal(end, timeZone).date;
  const hours = end && sameDay ? time.formatRange(start, end) : time.format(start);
  return plainSpaces(`${day}, ${hours}`);
}

/** Long date: "Tuesday, December 1" / "martes, 1 de diciembre". */
export function formatLongDate(instant: Date, language: Language, timeZone: string): string {
  return plainSpaces(
    new Intl.DateTimeFormat(LOCALES[language], { timeZone, weekday: 'long', month: 'long', day: 'numeric' }).format(instant),
  );
}

/** Short date with year: "Dec 1, 2026" / "1 dic 2026". Accepts an instant or a YYYY-MM-DD calendar date. */
export function formatShortDate(value: Date | string, language: Language, timeZone: string): string {
  const instant = typeof value === 'string' ? localTimeToInstant(value, 12 * 60, timeZone) : value;
  return plainSpaces(
    new Intl.DateTimeFormat(LOCALES[language], { timeZone, month: 'short', day: 'numeric', year: 'numeric' }).format(instant),
  );
}
