/**
 * Preferred visit times on a request: fixed choices stored as stable keys plus
 * the person's own note, so the office and the customer each read them in their
 * language later (never as translated sentences).
 *
 * Mirrors the `requests` module of @ias/shared (same keys, same " · " separator
 * in the one stored text) so rows written by either side read back the same.
 * Once the shared module ships, these can become re-exports of it.
 */
export const PREFERRED_TIME_SLOTS = ['asap', 'weekdayMorning', 'weekdayAfternoon', 'saturday'] as const;
export type PreferredTimeSlot = (typeof PREFERRED_TIME_SLOTS)[number];

/** Separator between the parts in the stored text. */
export const PREFERRED_TIMES_SEPARATOR = ' · ';
/** Longest note the app sends (the whole stored text stays under the API's 500). */
export const PREFERRED_TIMES_NOTE_MAX = 300;

export interface PreferredTimes {
  slots: PreferredTimeSlot[];
  note: string | null;
}

const SLOT_SET: ReadonlySet<string> = new Set(PREFERRED_TIME_SLOTS);

export function isPreferredTimeSlot(value: string): value is PreferredTimeSlot {
  return SLOT_SET.has(value);
}

/** The one-text form older API versions store: keys in canonical order, then the note (null when empty). */
export function encodePreferredTimes(slots: readonly PreferredTimeSlot[], note: string | null | undefined): string | null {
  const unique = PREFERRED_TIME_SLOTS.filter((slot) => slots.includes(slot));
  const trimmed = note?.trim() ?? '';
  const parts = [...unique, ...(trimmed ? [trimmed] : [])];
  return parts.length ? parts.join(PREFERRED_TIMES_SEPARATOR) : null;
}

/** Slots and note back from the stored text. Legacy free text ("Weekday mornings · call first") comes back as the note. */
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

/** The request's preferred times: the API's parsed fields when it sends them, otherwise parsed from the stored text. */
export function preferredTimesOf(request: {
  preferredTimes: string | null;
  preferredTimeSlots?: readonly string[] | null;
  preferredTimesNote?: string | null;
}): PreferredTimes {
  const slots = (request.preferredTimeSlots ?? []).filter(isPreferredTimeSlot);
  const note = request.preferredTimesNote?.trim() || null;
  if (slots.length || note) return { slots, note };
  return parsePreferredTimes(request.preferredTimes);
}
