import { describe, expect, it } from 'vitest';
import { membershipChargeDate, membershipInterval, membershipMissingPayment, membershipVisitStats } from './membership';

const visits = (...completedAt: (string | null)[]) => completedAt.map((c, i) => ({ id: String(i), dueDate: '2026-01-01', completedAt: c, jobId: null }));

describe('membershipVisitStats', () => {
  const now = '2026-12-16T15:00:00Z';

  it('counts only tune-ups completed this calendar year, out of the plan total', () => {
    // Deep Freeze: 2 a year; one done this year, one done last year, two scheduled for later.
    const m = { visitsPerYear: 2, visits: visits('2026-12-12T16:00:00Z', '2025-06-10T15:00:00Z', null, null) };
    expect(membershipVisitStats(m, now)).toEqual({ used: 1, total: 2 });
  });

  it('never shows more segments than the plan because of future visits', () => {
    const m = { visitsPerYear: 2, visits: visits(null, null, null, null) };
    expect(membershipVisitStats(m, now)).toEqual({ used: 0, total: 2 });
  });

  it('grows the total when more visits than planned were completed', () => {
    const m = { visitsPerYear: 2, visits: visits('2026-02-01T15:00:00Z', '2026-06-01T15:00:00Z', '2026-10-01T15:00:00Z') };
    expect(membershipVisitStats(m, now)).toEqual({ used: 3, total: 3 });
  });

  it('uses the Miami calendar year, not UTC', () => {
    // 11 PM in Miami on Dec 31, 2025 is already Jan 1 in UTC.
    const m = { visitsPerYear: 2, visits: visits('2026-01-01T04:00:00Z') };
    expect(membershipVisitStats(m, now)).toEqual({ used: 0, total: 2 });
  });
});

describe('membershipMissingPayment', () => {
  const base = { plan: 'deep_freeze', status: 'active', paymentMethod: null, cancelAtPeriodEnd: false } as const;
  it('flags an active or pending Deep Freeze with nothing to charge', () => {
    expect(membershipMissingPayment(base)).toBe(true);
    expect(membershipMissingPayment({ ...base, status: 'pending' })).toBe(true);
  });
  it('stays quiet when a card is saved, the plan is ending, the office bills it, or another notice applies', () => {
    expect(membershipMissingPayment({ ...base, paymentMethod: { id: 'pm', type: 'card', brand: 'visa', last4: '4242' } })).toBe(false);
    expect(membershipMissingPayment({ ...base, cancelAtPeriodEnd: true })).toBe(false);
    expect(membershipMissingPayment({ ...base, plan: 'glacier' })).toBe(false);
    expect(membershipMissingPayment({ ...base, status: 'past_due' })).toBe(false);
    expect(membershipMissingPayment({ ...base, status: 'canceled' })).toBe(false);
  });
});

describe('membershipInterval', () => {
  it('keeps yearly and quarterly agreements as such instead of printing them per month', () => {
    expect(membershipInterval({ billingInterval: 'year' })).toBe('year');
    expect(membershipInterval({ billingInterval: 'quarter' })).toBe('quarter');
    expect(membershipInterval({ billingInterval: 'month' })).toBe('month');
    expect(membershipInterval({ billingInterval: 'something-new' })).toBe('month');
  });
});

describe('membershipChargeDate', () => {
  it('is the first charge while pending, then the end of the paid period', () => {
    expect(membershipChargeDate({ status: 'pending', firstChargeAt: '2026-12-20T05:00:00Z', currentPeriodEnd: null })).toBe('2026-12-20T05:00:00Z');
    expect(membershipChargeDate({ status: 'active', firstChargeAt: '2026-11-20T05:00:00Z', currentPeriodEnd: '2027-01-05T05:00:00Z' })).toBe('2027-01-05T05:00:00Z');
  });
});
