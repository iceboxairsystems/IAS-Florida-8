import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '@ias/shared';
import {
  addDays,
  addMonths,
  deepFreezeFirstChargeAt,
  firstVisitDue,
  isBusinessDay,
  localDateTimeToUtc,
  nextVisitDates,
  visitIntervalMonths,
} from './schedule';

describe('first Deep Freeze charge (fourth business day, after the 3-business-day cancellation period)', () => {
  it('skips the three business days after a Monday sign-up', () => {
    // Monday Nov 30, 2026, 3 PM in Miami -> Friday Dec 4 at 10 AM EST.
    const at = deepFreezeFirstChargeAt(new Date('2026-11-30T20:00:00Z'), DEFAULT_SETTINGS);
    expect(at.toISOString()).toBe('2026-12-04T15:00:00.000Z');
  });

  it('skips weekends', () => {
    // Thursday Dec 3 -> Fri, Mon, Tue are the cancellation period -> Wednesday Dec 9.
    const at = deepFreezeFirstChargeAt(new Date('2026-12-03T15:00:00Z'), DEFAULT_SETTINGS);
    expect(at.toISOString()).toBe('2026-12-09T15:00:00.000Z');
  });

  it('skips holidays and uses the local date (late evening sign-up)', () => {
    const settings = { ...DEFAULT_SETTINGS, holidays: ['2026-12-25'] };
    // Tuesday Dec 22 at 11 PM in Miami is already Wednesday in UTC.
    const at = deepFreezeFirstChargeAt(new Date('2026-12-23T04:00:00Z'), settings);
    // Wed 23 (1), Thu 24 (2), Fri 25 holiday, Mon 28 (3) -> Tue Dec 29.
    expect(at.toISOString()).toBe('2026-12-29T15:00:00.000Z');
  });

  it('knows business days from the regular hours', () => {
    expect(isBusinessDay('2026-12-05', DEFAULT_SETTINGS)).toBe(false); // Saturday
    expect(isBusinessDay('2026-12-07', DEFAULT_SETTINGS)).toBe(true); // Monday
  });
});

describe('calendar helpers', () => {
  it('adds months clamping to the end of shorter months', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2027-11-30', 3)).toBe('2028-02-29');
    expect(addMonths('2026-12-04', 2)).toBe('2027-02-04');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('converts local wall-clock time across daylight saving time', () => {
    expect(localDateTimeToUtc('2026-07-01', 600, 'America/New_York').toISOString()).toBe(
      '2026-07-01T14:00:00.000Z',
    );
    expect(localDateTimeToUtc('2026-12-01', 0, 'America/New_York').toISOString()).toBe(
      '2026-12-01T05:00:00.000Z',
    );
  });
});

describe('maintenance schedule', () => {
  it('puts the first Deep Freeze tune-up after the third monthly payment, then every 6 months', () => {
    expect(firstVisitDue('deep_freeze', '2026-12-04', 2)).toBe('2027-02-04');
    expect(visitIntervalMonths(2)).toBe(6);
    expect(
      nextVisitDates({
        anchor: '2027-02-04',
        latest: null,
        today: '2026-12-04',
        intervalMonths: 6,
        horizon: '2027-12-04',
      }),
    ).toEqual(['2027-02-04', '2027-08-04']);
  });

  it('schedules Glacier quarterly and only adds dates after the last one', () => {
    expect(firstVisitDue('glacier', '2026-12-01', 4)).toBe('2027-03-01');
    expect(
      nextVisitDates({
        anchor: '2027-03-01',
        latest: '2027-06-01',
        today: '2027-05-01',
        intervalMonths: 3,
        horizon: '2028-05-01',
      }),
    ).toEqual(['2027-09-01', '2027-12-01', '2028-03-01']);
    expect(visitIntervalMonths(5)).toBe(2);
  });

  it('never schedules visits in the past', () => {
    expect(
      nextVisitDates({
        anchor: '2026-01-01',
        latest: null,
        today: '2026-11-30',
        intervalMonths: 3,
        horizon: '2027-03-01',
      }),
    ).toEqual(['2027-01-01']);
  });
});
