import { useMemo } from 'react';
import { formatMoney, formatUsPhone, type Language } from '@ias/shared';
import { LOCALES } from '../i18n/translate';
import {
  BUSINESS_TIME_ZONE,
  formatClock,
  formatClockRange,
  toDate,
  zonedParts,
  type DateLike,
} from '../lib/datetime';
import { useI18n } from './I18nProvider';

export type DateStyle = 'short' | 'medium' | 'long' | 'weekday' | 'monthDay' | 'day' | 'full';

const DATE_OPTIONS: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  /** 12/2/26 */
  short: { month: 'numeric', day: 'numeric', year: '2-digit' },
  /** Dec 2, 2026 */
  medium: { month: 'short', day: 'numeric', year: 'numeric' },
  /** December 2, 2026 */
  long: { month: 'long', day: 'numeric', year: 'numeric' },
  /** Tue, Dec 2 */
  weekday: { weekday: 'short', month: 'short', day: 'numeric' },
  /** Dec 2 */
  monthDay: { month: 'short', day: 'numeric' },
  /** Tuesday, December 2 */
  day: { weekday: 'long', month: 'long', day: 'numeric' },
  /** Tuesday, December 2, 2026 */
  full: { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' },
};

export interface Formatters {
  language: Language;
  locale: string;
  timeZone: string;
  /** 10593 → "$105.93" */
  money: (cents: number) => string;
  number: (value: number, options?: Intl.NumberFormatOptions) => string;
  /** Fraction → "12%" */
  percent: (fraction: number, digits?: number) => string;
  /** Date in the business time zone. */
  date: (value: DateLike, style?: DateStyle) => string;
  /** "8:30 AM" */
  time: (value: DateLike) => string;
  /** "Tue, Dec 2 · 8:30 AM" */
  dateTime: (value: DateLike) => string;
  /** "8–10 AM" */
  timeRange: (start: DateLike, end: DateLike) => string;
  /** Arrival window: "Tue, Dec 2 · 8–10 AM" */
  window: (start: DateLike, end: DateLike) => string;
  /** "in 2 hours", "3 days ago" */
  relative: (value: DateLike, now?: Date) => string;
  /** +13055551234 → "(305) 555-1234" */
  phone: (e164: string) => string;
  /** Minutes since midnight → "8 AM" */
  clock: (minutes: number) => string;
  /** Minutes since midnight → "8–10 AM" */
  clockRange: (start: number, end: number) => string;
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>();
function dateFormatter(locale: string, style: DateStyle, timeZone: string): Intl.DateTimeFormat {
  const key = `${locale}|${style}|${timeZone}`;
  let fmt = dateFormatters.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, { ...DATE_OPTIONS[style], timeZone });
    dateFormatters.set(key, fmt);
  }
  return fmt;
}

/** Builds formatters for a language without React (useful in tests and non-component code). */
export function createFormatters(language: Language, timeZone = BUSINESS_TIME_ZONE): Formatters {
  const locale = LOCALES[language];
  const date = (value: DateLike, style: DateStyle = 'medium') =>
    dateFormatter(locale, style, timeZone).format(toDate(value));
  const time = (value: DateLike) => formatClock(zonedParts(value, timeZone).minutes, locale);
  const timeRange = (start: DateLike, end: DateLike) =>
    formatClockRange(zonedParts(start, timeZone).minutes, zonedParts(end, timeZone).minutes, locale);
  const relativeFmt = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  return {
    language,
    locale,
    timeZone,
    money: (cents) => formatMoney(cents, language),
    number: (value, options) => new Intl.NumberFormat(locale, options).format(value),
    percent: (fraction, digits = 0) =>
      new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: digits }).format(fraction),
    date,
    time,
    dateTime: (value) => `${date(value, 'weekday')} · ${time(value)}`,
    timeRange,
    window: (start, end) => `${date(start, 'weekday')} · ${timeRange(start, end)}`,
    relative: (value, now = new Date()) => {
      const diff = toDate(value).getTime() - now.getTime();
      const abs = Math.abs(diff);
      const minute = 60_000;
      const hour = 60 * minute;
      const day = 24 * hour;
      if (abs < hour) return relativeFmt.format(Math.round(diff / minute), 'minute');
      if (abs < day) return relativeFmt.format(Math.round(diff / hour), 'hour');
      if (abs < 30 * day) return relativeFmt.format(Math.round(diff / day), 'day');
      if (abs < 365 * day) return relativeFmt.format(Math.round(diff / (30 * day)), 'month');
      return relativeFmt.format(Math.round(diff / (365 * day)), 'year');
    },
    phone: (e164) => formatUsPhone(e164),
    clock: (minutes) => formatClock(minutes, locale),
    clockRange: (start, end) => formatClockRange(start, end, locale),
  };
}

/** Money, date, time and arrival-window formatters in the current language (America/New_York). */
export function useFormatters(): Formatters {
  const { language } = useI18n();
  return useMemo(() => createFormatters(language), [language]);
}
