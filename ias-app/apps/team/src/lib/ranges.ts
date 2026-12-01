import { addDays } from '@ias/ui';

export type RangePreset = 'month' | 'last_month' | '30d' | 'year';

/** Date range for a report preset, as local YYYY-MM-DD dates (inclusive). */
export function presetRange(preset: RangePreset, today: string): { from: string; to: string } {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const pad = (n: number) => String(n).padStart(2, '0');
  switch (preset) {
    case 'month':
      return { from: `${y}-${pad(m)}-01`, to: today };
    case 'last_month': {
      const ly = m === 1 ? y - 1 : y;
      const lm = m === 1 ? 12 : m - 1;
      return { from: `${ly}-${pad(lm)}-01`, to: addDays(`${y}-${pad(m)}-01`, -1) };
    }
    case '30d':
      return { from: addDays(today, -29), to: today };
    default:
      return { from: `${y}-01-01`, to: today };
  }
}
