import { describe, expect, it } from 'vitest';
import { encodePreferredTimes, parsePreferredTimes, preferredTimesOf } from './preferredTimes';

describe('preferred times', () => {
  it('stores keys in a fixed order plus the note, never translated sentences', () => {
    expect(encodePreferredTimes(['saturday', 'asap'], '  call before coming ')).toBe('asap · saturday · call before coming');
    expect(encodePreferredTimes([], '')).toBeNull();
    expect(encodePreferredTimes(['weekdayMorning'], null)).toBe('weekdayMorning');
  });

  it('reads keys and the note back, and keeps legacy free text as the note', () => {
    expect(parsePreferredTimes('asap · saturday · call before coming')).toEqual({ slots: ['asap', 'saturday'], note: 'call before coming' });
    expect(parsePreferredTimes('Weekday mornings · Saturday · call first')).toEqual({ slots: [], note: 'Weekday mornings · Saturday · call first' });
    expect(parsePreferredTimes(null)).toEqual({ slots: [], note: null });
  });

  it('prefers the parsed fields when the API sends them', () => {
    expect(preferredTimesOf({ preferredTimes: 'ignored', preferredTimeSlots: ['saturday', 'bogus'], preferredTimesNote: ' after 2 PM ' })).toEqual({
      slots: ['saturday'],
      note: 'after 2 PM',
    });
    expect(preferredTimesOf({ preferredTimes: 'asap · note', preferredTimeSlots: [], preferredTimesNote: null })).toEqual({ slots: ['asap'], note: 'note' });
    expect(preferredTimesOf({ preferredTimes: 'Any morning this week' })).toEqual({ slots: [], note: 'Any morning this week' });
  });
});
