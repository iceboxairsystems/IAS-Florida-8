/**
 * Address helpers for properties.
 */
import type { County } from '@ias/shared';

type Range = readonly [number, number];

// USPS 5-digit ZIP ranges. Used only to pre-fill the county; the office can correct it.
const MIAMI_DADE: readonly Range[] = [
  [33010, 33018],
  [33030, 33035],
  [33039, 33039],
  [33054, 33056],
  [33090, 33090],
  [33092, 33092],
  [33101, 33299],
];

const BROWARD: readonly Range[] = [
  [33004, 33004],
  [33009, 33009],
  [33019, 33029],
  [33060, 33077],
  [33081, 33084],
  [33093, 33093],
  [33097, 33097],
  [33301, 33394],
  [33441, 33443],
];

const inRanges = (zip: number, ranges: readonly Range[]) =>
  ranges.some(([from, to]) => zip >= from && zip <= to);

/** Best guess of the county for a ZIP code (Miami-Dade, Broward, or other). */
export function guessCountyFromZip(zip: string): County {
  const five = Number(zip.trim().slice(0, 5));
  if (!Number.isInteger(five)) return 'other';
  if (inRanges(five, MIAMI_DADE)) return 'miami_dade';
  if (inRanges(five, BROWARD)) return 'broward';
  return 'other';
}

/** "123 Ocean Dr, Apt 4, Miami, FL 33139" */
export function formatAddress(p: {
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  zip: string;
}): string {
  return [p.line1, p.line2, p.city, `${p.state} ${p.zip}`].filter(Boolean).join(', ');
}

/** Escapes LIKE/ILIKE wildcards so user input matches literally (backslash is Postgres' default escape). */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (c) => `\\${c}`);
}
