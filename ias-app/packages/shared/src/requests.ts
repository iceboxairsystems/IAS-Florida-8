/**
 * Preferred visit times on a service request.
 *
 * The client app offers fixed choices plus a free-text note. The choices are
 * stored as stable keys (never as translated sentences) so the office and the
 * customer each read them in their own language later. Storage is one text
 * column (`service_requests.preferred_times`): the keys and the note are
 * joined with " · " and parsed back with `parsePreferredTimes`, which also
 * understands rows written before this change (plain free text → note).
 */
import type { Language } from './enums';

export const PREFERRED_TIME_SLOTS = ['asap', 'weekdayMorning', 'weekdayAfternoon', 'saturday'] as const;
export type PreferredTimeSlot = (typeof PREFERRED_TIME_SLOTS)[number];

export const PREFERRED_TIME_SLOT_LABELS: Record<PreferredTimeSlot, Record<Language, string>> = {
  asap: { en: 'As soon as possible', es: 'Lo antes posible' },
  weekdayMorning: { en: 'Weekday mornings', es: 'Entre semana en la mañana' },
  weekdayAfternoon: { en: 'Weekday afternoons', es: 'Entre semana en la tarde' },
  saturday: { en: 'Saturday', es: 'Sábado' },
};

/** Separator between the parts in storage (and in legacy text written by the client app). */
export const PREFERRED_TIMES_SEPARATOR = ' · ';
/** Longest note the client app may send (the whole stored text stays under 500). */
export const PREFERRED_TIMES_NOTE_MAX = 300;

export interface PreferredTimes {
  slots: PreferredTimeSlot[];
  note: string | null;
}

const SLOT_SET: ReadonlySet<string> = new Set(PREFERRED_TIME_SLOTS);

export function isPreferredTimeSlot(value: string): value is PreferredTimeSlot {
  return SLOT_SET.has(value);
}

/** What the API stores for the given slots and note (null when both are empty). */
export function encodePreferredTimes(slots: readonly PreferredTimeSlot[], note: string | null | undefined): string | null {
  const unique = PREFERRED_TIME_SLOTS.filter((slot) => slots.includes(slot));
  const trimmed = note?.trim() ?? '';
  const parts = [...unique, ...(trimmed ? [trimmed] : [])];
  return parts.length ? parts.join(PREFERRED_TIMES_SEPARATOR) : null;
}

/** Slots and note back from the stored text. Legacy free text comes back as the note. */
export function parsePreferredTimes(stored: string | null | undefined): PreferredTimes {
  if (!stored) return { slots: [], note: null };
  const slots: PreferredTimeSlot[] = [];
  const rest: string[] = [];
  for (const part of stored.split(PREFERRED_TIMES_SEPARATOR)) {
    const value = part.trim();
    if (!value) continue;
    if (isPreferredTimeSlot(value)) {
      if (!slots.includes(value)) slots.push(value);
    } else rest.push(value);
  }
  return { slots, note: rest.length ? rest.join(PREFERRED_TIMES_SEPARATOR) : null };
}

/** One readable line in the given language: "Weekday mornings · Saturday · call before coming". */
export function preferredTimesText(times: PreferredTimes, language: Language): string | null {
  const parts = [...times.slots.map((slot) => PREFERRED_TIME_SLOT_LABELS[slot][language]), ...(times.note ? [times.note] : [])];
  return parts.length ? parts.join(PREFERRED_TIMES_SEPARATOR) : null;
}
