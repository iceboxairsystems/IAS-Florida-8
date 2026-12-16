/**
 * Preferred visit times on a request: fixed choices stored as stable keys plus
 * the person's own note, so the office and the customer each read them in their
 * language later (never as translated sentences).
 *
 * The keys, the separator and the codec are the shared contract (@ias/shared
 * `requests`), the same the API stores and the team app reads; only the reading
 * of an API answer (`preferredTimesOf`) lives here.
 */
import { isPreferredTimeSlot, parsePreferredTimes, type PreferredTimes } from '@ias/shared';

export {
  PREFERRED_TIMES_NOTE_MAX,
  PREFERRED_TIMES_SEPARATOR,
  PREFERRED_TIME_SLOTS,
  encodePreferredTimes,
  isPreferredTimeSlot,
  parsePreferredTimes,
  type PreferredTimeSlot,
  type PreferredTimes,
} from '@ias/shared';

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
