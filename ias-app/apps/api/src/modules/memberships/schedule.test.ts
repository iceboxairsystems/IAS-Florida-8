import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '@ias/shared';
import {
  addDays,
  addMonths,
  coveredByExisting,
  daysBetween,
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
        existing: [],
        today: '2026-12-04',
        intervalMonths: 6,
        horizon: '2027-12-04',
      }),
    ).toEqual(['2027-02-04', '2027-08-04']);
  });

  it('schedules Glacier quarterly and only adds the cadence dates that have no visit yet', () => {
    expect(firstVisitDue('glacier', '2026-12-01', 4)).toBe('2027-03-01');
    expect(
      nextVisitDates({
        anchor: '2027-03-01',
        existing: ['2027-03-01', '2027-06-01'],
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
        existing: [],
        today: '2026-11-30',
        intervalMonths: 3,
        horizon: '2027-03-01',
      }),
    ).toEqual(['2027-01-01']);
  });

  it('treats a visit within half an interval of a cadence date as that period\'s visit (no near-duplicates)', () => {
    expect(daysBetween('2027-03-16', '2027-03-21')).toBe(5);
    expect(daysBetween('2027-03-21', '2027-03-16')).toBe(-5);
    // Quarterly: anything closer than ~45 days stands in for the cadence date; farther is a separate visit.
    expect(coveredByExisting('2027-03-21', ['2027-03-16'], 3)).toBe(true);
    expect(coveredByExisting('2027-03-21', ['2027-02-04'], 3)).toBe(true);
    expect(coveredByExisting('2027-03-21', ['2027-01-30'], 3)).toBe(false);
    // Every 6 months: ~91 days.
    expect(coveredByExisting('2027-06-12', ['2027-03-20'], 6)).toBe(true);
    expect(coveredByExisting('2027-06-12', ['2027-03-10'], 6)).toBe(false);

    // The wave 3 demo case: visits seeded every 90 days (off the month cadence) must not get a twin 5 days later.
    const glacier = nextVisitDates({
      anchor: '2026-03-21',
      existing: ['2026-03-21', '2026-06-19', '2026-09-17', '2026-12-16', '2027-03-16'],
      today: '2026-12-16',
      intervalMonths: 3,
      horizon: '2027-12-16',
    });
    expect(glacier).toEqual(['2027-06-21', '2027-09-21']);
    // A visit the office moved by a few weeks keeps the cadence without adding a second visit for that period.
    expect(
      nextVisitDates({
        anchor: '2027-02-04',
        existing: ['2027-02-04', '2027-08-25'],
        today: '2027-02-05',
        intervalMonths: 6,
        horizon: '2028-02-05',
      }),
    ).toEqual(['2028-02-04']);
    // An extra visit done today (recordMaintenanceVisit) counts for the period it falls in.
    expect(
      nextVisitDates({
        anchor: '2026-12-04',
        existing: ['2026-12-04', '2027-05-20'],
        today: '2027-05-20',
        intervalMonths: 6,
        horizon: '2028-05-20',
      }),
    ).toEqual(['2027-12-04']);
  });

  it('fills gaps in the cadence so the plan keeps its visits per year', () => {
    expect(
      nextVisitDates({
        anchor: '2026-01-10',
        existing: ['2026-01-10', '2027-01-10'],
        today: '2026-03-01',
        intervalMonths: 3,
        horizon: '2027-03-01',
      }),
    ).toEqual(['2026-04-10', '2026-07-10', '2026-10-10']);
  });
});
