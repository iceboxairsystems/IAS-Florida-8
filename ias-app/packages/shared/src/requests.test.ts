import { describe, expect, it } from 'vitest';
import { encodePreferredTimes, parsePreferredTimes, preferredTimesText } from './requests';

describe('preferred visit times', () => {
  it('stores stable keys plus the note and reads them back', () => {
    const stored = encodePreferredTimes(['saturday', 'asap', 'asap'], '  call before coming  ');
    expect(stored).toBe('asap · saturday · call before coming');
    expect(parsePreferredTimes(stored)).toEqual({ slots: ['asap', 'saturday'], note: 'call before coming' });
    expect(preferredTimesText(parsePreferredTimes(stored), 'es')).toBe('Lo antes posible · Sábado · call before coming');
    expect(preferredTimesText(parsePreferredTimes(stored), 'en')).toBe('As soon as possible · Saturday · call before coming');
  });

  it('keeps legacy free text as the note and handles empty values', () => {
    expect(parsePreferredTimes('Weekday mornings · Saturday · [QA] call first')).toEqual({
      slots: [],
      note: 'Weekday mornings · Saturday · [QA] call first',
    });
    expect(parsePreferredTimes(null)).toEqual({ slots: [], note: null });
    expect(encodePreferredTimes([], '')).toBeNull();
    expect(encodePreferredTimes([], 'Dec 3 after 2pm')).toBe('Dec 3 after 2pm');
    expect(preferredTimesText({ slots: [], note: null }, 'en')).toBeNull();
  });
});
