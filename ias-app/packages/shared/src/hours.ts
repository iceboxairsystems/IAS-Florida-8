import type { BusinessSettings, WeeklyHours } from './settings';

export interface LocalDateTime {
  /** YYYY-MM-DD in the business time zone. */
  date: string;
  /** 0 = Sunday ... 6 = Saturday. */
  weekday: number;
  /** Minutes since local midnight. */
  minutes: number;
}

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Converts an instant to wall-clock parts in `timeZone` (handles DST through Intl). */
export function toLocal(instant: Date, timeZone: string): LocalDateTime {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  const weekday = WEEKDAY_INDEX[get('weekday')];
  if (weekday === undefined) throw new Error('Could not resolve weekday');
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    weekday,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

/** "HH:MM" to minutes since midnight. */
export function parseClock(value: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) throw new Error(`Invalid time "${value}", expected HH:MM`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** True when `instant` falls inside the given weekly hours (open inclusive, close exclusive). */
export function isWithinHours(instant: Date, hours: WeeklyHours, timeZone: string, holidays: string[] = []): boolean {
  const local = toLocal(instant, timeZone);
  if (holidays.includes(local.date)) return false;
  const day = hours[local.weekday];
  if (!day) return false;
  return local.minutes >= parseClock(day.open) && local.minutes < parseClock(day.close);
}

/** Whether a visit at `instant` carries the after-hours fee (weekday evenings, weekends, holidays). */
export function isAfterHours(instant: Date, settings: Pick<BusinessSettings, 'regularHours' | 'timezone' | 'holidays'>): boolean {
  return !isWithinHours(instant, settings.regularHours, settings.timezone, settings.holidays);
}

/** Whether emergency dispatch is still open at `instant` (every day until `emergencyDispatchUntil`). */
export function isEmergencyDispatchOpen(
  instant: Date,
  settings: Pick<BusinessSettings, 'timezone' | 'emergencyDispatchFrom' | 'emergencyDispatchUntil'>,
): boolean {
  const local = toLocal(instant, settings.timezone);
  return (
    local.minutes >= parseClock(settings.emergencyDispatchFrom) &&
    local.minutes < parseClock(settings.emergencyDispatchUntil)
  );
}
