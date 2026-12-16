import { describe, expect, it } from 'vitest';
import { addMinutesToClock, dayRange, daysBetween, greetingPeriod, localClock, localDate, weekRange, zonedToUtc } from './time';
import { agingBucket, agingSummary, bpsToPercentText, centsToInput, checkOfflineAmount, daysOverdue, parseCentsInput, percentTextToBps } from './money';
import { hexToHsl, techColor } from './colors';
import { presetRange } from './ranges';

describe('Miami business time', () => {
  it('converts local wall-clock times to UTC across daylight saving', () => {
    expect(zonedToUtc('2026-12-01', '08:00')).toBe('2026-12-01T13:00:00.000Z'); // EST (UTC−5)
    expect(zonedToUtc('2026-07-15', '08:00')).toBe('2026-07-15T12:00:00.000Z'); // EDT (UTC−4)
    expect(zonedToUtc('2026-03-08', '12:00')).toBe('2026-03-08T16:00:00.000Z'); // DST starts that night
    expect(zonedToUtc('2026-11-01', '12:00')).toBe('2026-11-01T17:00:00.000Z'); // DST ended
  });

  it('reads instants back as Miami dates and clocks', () => {
    expect(localDate('2026-12-01T03:30:00Z')).toBe('2026-11-30');
    expect(localClock('2026-12-01T13:30:00Z')).toBe('08:30');
  });

  it('builds day and week ranges', () => {
    expect(dayRange('2026-12-01')).toEqual({ from: '2026-12-01T05:00:00.000Z', to: '2026-12-02T05:00:00.000Z' });
    const week = weekRange('2026-12-02');
    expect(week.days[0]).toBe('2026-11-29');
    expect(week.days[6]).toBe('2026-12-05');
    expect(week.from).toBe('2026-11-29T05:00:00.000Z');
    expect(week.to).toBe('2026-12-06T05:00:00.000Z');
  });

  it('does small date math', () => {
    expect(daysBetween('2026-11-30', '2026-12-31')).toBe(31);
    expect(addMinutesToClock('08:00', 120)).toBe('10:00');
    expect(addMinutesToClock('23:00', 120)).toBe('23:59');
    expect(greetingPeriod(new Date('2026-12-01T13:00:00Z'))).toBe('morning');
    expect(greetingPeriod(new Date('2026-12-01T19:00:00Z'))).toBe('afternoon');
    expect(greetingPeriod(new Date('2026-12-02T00:30:00Z'))).toBe('evening');
  });
});

describe('money helpers', () => {
  it.each([
    ['105.93', 10593],
    ['$1,050', 105000],
    ['1,250.00', 125000],
    ['1,250.5', 125050],
    ['1050.5', 105050],
    ['105.', 10500],
    ['.5', 50],
    [' 20 ', 2000],
    ['7', 700],
    ['0', 0],
    ['12,5', 1250],
    ['89,99', 8999],
    ['1.250,00', 125000],
    ['12.345.678,90', 1234567890],
    ['$ 1 250,00', 125000],
  ])('parses %j as %d cents (both decimal conventions)', (text, cents) => {
    expect(parseCentsInput(text)).toBe(cents);
  });

  it('reads "1.234" as one thousand two hundred thirty-four dollars (the shared grouping rule, same as the API import)', () => {
    expect(parseCentsInput('1.234')).toBe(123400);
    expect(parseCentsInput('1,234')).toBe(123400);
    // Three digits after the last separator always group, whatever the separators ("1.250,000" is $1,250,000).
    expect(parseCentsInput('1.250,000')).toBe(125000000);
  });

  it.each(['', '$', 'abc', '1,0500', '1,23,4', '-5', '1e3', '12.3.4', '89,999,', '1234567890', '.', '$.'])(
    'rejects %j',
    (text) => {
      expect(parseCentsInput(text)).toBeNull();
    },
  );

  it('formats cents for editing without float drift', () => {
    expect(centsToInput(10593)).toBe('105.93');
    expect(centsToInput(5)).toBe('0.05');
    expect(centsToInput(100000)).toBe('1000.00');
    expect(centsToInput(-5)).toBe('-0.05');
    expect(centsToInput(null)).toBe('');
    expect(parseCentsInput(centsToInput(33333))).toBe(33333);
  });

  it('checks offline amounts against the balance', () => {
    expect(checkOfflineAmount('120', 12000)).toEqual({ cents: 12000, problem: null });
    expect(checkOfflineAmount('50', 12000)).toEqual({ cents: 5000, problem: null });
    expect(checkOfflineAmount('1,50', 12000)).toEqual({ cents: 150, problem: null });
    expect(checkOfflineAmount('0', 12000).problem).toBe('zero');
    expect(checkOfflineAmount('120.01', 12000).problem).toBe('over_balance');
    expect(checkOfflineAmount('ten', 12000)).toEqual({ cents: null, problem: 'invalid' });
  });

  it('converts percentages and basis points', () => {
    expect(bpsToPercentText(700)).toBe('7');
    expect(bpsToPercentText(725)).toBe('7.25');
    expect(bpsToPercentText(750)).toBe('7.5');
    expect(percentTextToBps('7')).toBe(700);
    expect(percentTextToBps('7,25%')).toBe(725);
    expect(percentTextToBps('seven')).toBeNull();
  });

  it('ages unpaid invoices by days past due, following the API', () => {
    // The API decides: no count and no badge until it calls the invoice overdue, then its own number.
    expect(daysOverdue({ overdue: false, daysOverdue: 0 })).toBe(0);
    expect(daysOverdue({ overdue: true, daysOverdue: 30 })).toBe(30);
    expect(daysOverdue({ overdue: true, daysOverdue: 1 })).toBe(1);
    // A badge never says "0 days" (the two fields come from one rule, so this is only a guard).
    expect(daysOverdue({ overdue: true, daysOverdue: 0 })).toBe(1);
    expect(agingBucket(0)).toBe('current');
    expect(agingBucket(30)).toBe('1_30');
    expect(agingBucket(45)).toBe('31_60');
    expect(agingBucket(90)).toBe('61_90');
    expect(agingBucket(91)).toBe('90_plus');
    const summary = agingSummary([
      { balanceCents: 1000, status: 'open', overdue: false, daysOverdue: 0 },
      { balanceCents: 2000, status: 'partially_paid', overdue: true, daysOverdue: 11 },
      { balanceCents: 4000, status: 'open', overdue: true, daysOverdue: 122 },
      { balanceCents: 9999, status: 'paid', overdue: false, daysOverdue: 0 },
    ]);
    expect(summary.current).toEqual({ count: 1, balanceCents: 1000 });
    expect(summary['1_30']).toEqual({ count: 1, balanceCents: 2000 });
    expect(summary['90_plus']).toEqual({ count: 1, balanceCents: 4000 });
  });
});

describe('technician colors', () => {
  it('maps calendar hex colors to design-system tones', () => {
    expect(hexToHsl('#000000')).toEqual({ h: 0, s: 0, l: 0 });
    expect(techColor('#0EA5E9')).toBe('ice');
    expect(techColor('#22C55E')).toBe('mint');
    expect(techColor('#F97316')).toBe('sunset');
    expect(techColor('#8B5CF6')).toBe('violet');
    expect(techColor('#64748B')).toBe('slate');
    expect(techColor('not a color')).toBe('slate');
  });
});

describe('report date presets', () => {
  it('computes ranges in local dates', () => {
    expect(presetRange('month', '2026-12-15')).toEqual({ from: '2026-12-01', to: '2026-12-15' });
    expect(presetRange('last_month', '2026-12-15')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(presetRange('last_month', '2027-01-10')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(presetRange('30d', '2026-12-15')).toEqual({ from: '2026-11-16', to: '2026-12-15' });
    expect(presetRange('year', '2026-12-15')).toEqual({ from: '2026-01-01', to: '2026-12-15' });
  });
});
