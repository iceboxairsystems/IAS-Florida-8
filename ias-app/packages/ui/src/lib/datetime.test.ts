import { describe, expect, it } from 'vitest';
import { createFormatters } from '../providers/useFormatters';
import { layoutOverlaps, type ScheduleJob } from '../components/ScheduleGrid';
import { formatClockRange, toDate, weekDays, zonedParts } from './datetime';

/** Dec 2 2026, h:m in Miami (EST = UTC−5). */
const ny = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 2, h + 5, m));

describe('business-time formatting (America/New_York)', () => {
  it('formats arrival windows like "Wed, Dec 2 · 8–10 AM"', () => {
    const f = createFormatters('en');
    expect(f.window(ny(8), ny(10))).toBe('Wed, Dec 2 · 8–10 AM');
    expect(f.timeRange(ny(11), ny(13))).toBe('11 AM–1 PM');
    expect(f.timeRange(ny(8, 30), ny(10))).toBe('8:30–10 AM');
  });

  it('formats in Spanish', () => {
    const es = createFormatters('es').window(ny(8), ny(10));
    expect(es).toMatch(/^mié/);
    expect(es).toContain('8–10');
  });

  it('formats clock ranges from minutes', () => {
    expect(formatClockRange(480, 600)).toBe('8–10 AM');
    expect(formatClockRange(1020, 1320)).toBe('5–10 PM');
  });

  it('uses the business zone, not the device zone', () => {
    const late = new Date('2026-12-03T03:30:00Z'); // 10:30 PM Dec 2 in Miami
    expect(zonedParts(late).date).toBe('2026-12-02');
    expect(zonedParts(late).minutes).toBe(22 * 60 + 30);
  });

  it('keeps bare calendar dates on the same day', () => {
    expect(zonedParts(toDate('2019-05-14')).date).toBe('2019-05-14');
    expect(createFormatters('en').date('2019-05-14')).toBe('May 14, 2019');
  });

  it('lists the 7 days of the week', () => {
    expect(weekDays(ny(12))).toEqual([
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
    ]);
    expect(weekDays(ny(12), 1)[0]).toBe('2026-11-30');
  });
});

describe('layoutOverlaps (ScheduleGrid)', () => {
  const job = (id: string): ScheduleJob => ({ id, title: id, start: 0, end: 0, technicianIds: [], status: 'scheduled' });

  it('puts overlapping jobs side by side and keeps separate clusters full width', () => {
    const placed = layoutOverlaps([
      { job: job('a'), startMin: 480, endMin: 840 },
      { job: job('b'), startMin: 660, endMin: 720 },
      { job: job('c'), startMin: 720, endMin: 780 },
      { job: job('d'), startMin: 900, endMin: 960 },
    ]);
    const byId = Object.fromEntries(placed.map((p) => [p.job.id, p]));
    expect(byId.a).toMatchObject({ lane: 0, lanes: 2 });
    expect(byId.b).toMatchObject({ lane: 1, lanes: 2 });
    expect(byId.c).toMatchObject({ lane: 1, lanes: 2 });
    expect(byId.d).toMatchObject({ lane: 0, lanes: 1 });
  });
});
