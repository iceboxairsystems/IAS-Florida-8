/**
 * Local-day helpers for the business time zone (America/New_York by default).
 * `toLocal` in @ias/shared goes from an instant to wall-clock time; these go
 * the other way (a local date to the UTC instants that bound it), handling DST.
 */
import { toLocal, type Language } from '@ias/shared';

/** Offset of `timeZone` at `instant`, in ms (local wall time minus UTC). */
function offsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  const wall = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  const whole = instant.getTime() - instant.getUTCMilliseconds();
  return wall - whole;
}

function parseDate(date: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`Invalid date "${date}"`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** The instant of local midnight at the start of `date` (YYYY-MM-DD) in `timeZone`. */
export function localMidnight(date: string, timeZone: string): Date {
  const [y, m, d] = parseDate(date);
  const wall = Date.UTC(y, m - 1, d);
  // Two passes settle the offset even on DST change days.
  let guess = wall - offsetMs(new Date(wall), timeZone);
  guess = wall - offsetMs(new Date(guess), timeZone);
  return new Date(guess);
}

/** Adds whole days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = parseDate(date);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** [start, end) instants of a local day. */
export function localDayRange(date: string, timeZone: string): { start: Date; end: Date } {
  return { start: localMidnight(date, timeZone), end: localMidnight(addDays(date, 1), timeZone) };
}

/** Today's local date (YYYY-MM-DD). */
export function localToday(now: Date, timeZone: string): string {
  return toLocal(now, timeZone).date;
}

/** [start of the local month containing `date`, start of the next month). */
export function localMonthRange(date: string, timeZone: string): { start: Date; end: Date } {
  const [y, m] = parseDate(date);
  const first = `${y}-${String(m).padStart(2, '0')}-01`;
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return { start: localMidnight(first, timeZone), end: localMidnight(next, timeZone) };
}

const LOCALES: Record<Language, string> = { en: 'en-US', es: 'es-US' };

/** Human date and time strings for customer messages, in the customer's language. */
export function formatVisitTimes(
  start: Date,
  end: Date | null,
  language: Language,
  timeZone: string,
): { date: string; time: string; window: string } {
  const locale = LOCALES[language];
  const date = new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(start);
  const clock = new Intl.DateTimeFormat(locale, { timeZone, hour: 'numeric', minute: '2-digit' });
  const time = clock.format(start);
  const window = end ? `${time} – ${clock.format(end)}` : time;
  return { date, time, window };
}
