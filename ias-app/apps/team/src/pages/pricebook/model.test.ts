import { describe, expect, it } from 'vitest';
import type { PriceBookItemDto } from '@ias/shared';
import { allGroupKeys, filterPriceBookItems, groupPriceBook, marginOf, matchesPriceBookSearch, subcategoriesOf } from './model';
import { PRICE_BOOK_STRINGS, fillString } from './strings';

const item = (overrides: Partial<PriceBookItemDto> & Pick<PriceBookItemDto, 'id' | 'code' | 'name' | 'category'>): PriceBookItemDto => ({
  nameEs: null,
  description: null,
  descriptionEs: null,
  subcategory: null,
  unit: 'each',
  unitPriceCents: 1000,
  taxable: false,
  memberDiscountEligible: true,
  active: true,
  sortOrder: 0,
  partNumber: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

const items: PriceBookItemDto[] = [
  item({ id: '1', code: 'M-0003', name: 'Dual Run Capacitor 45/5 MFD 440V', nameEs: 'Capacitor doble 45/5 MFD 440V', category: 'material', subcategory: 'Dual run capacitor', partNumber: 'PRCFD455A', unitCostCents: 2697, unitPriceCents: 6743 }),
  item({ id: '2', code: 'M-0005', name: 'Contactor 2-Pole 30A 24V', category: 'material', subcategory: 'Contactor', partNumber: 'C230A' }),
  item({ id: '3', code: 'M-0026', name: 'Foaming coil cleaner', category: 'material', subcategory: 'Chemicals' }),
  item({ id: '4', code: 'M-0077', name: 'Blower Wheel', category: 'material' }),
  item({ id: '5', code: 'S-0077', name: 'Replace Blower Motor', nameEs: 'Cambio de motor del soplador', category: 'repair', subcategory: 'Blower Motors', unitPriceCents: 90950, unitCostCents: 19632 }),
  item({ id: '6', code: 'S-0110', name: 'Clean Coils', nameEs: 'Limpieza de serpentines', category: 'maintenance', subcategory: 'Coils', unitPriceCents: 62060, unitCostCents: 12000 }),
  item({ id: '7', code: 'S-9010', name: 'Compressor Replacement (quote on site)', category: 'repair', subcategory: 'Major Components', unitPriceCents: 0, unitCostCents: 12000 }),
  item({ id: '8', code: 'DIAG-RES', name: 'Diagnostic / Estimate Visit', category: 'diagnostic', subcategory: 'Diagnostic & Tune-Up', unitPriceCents: 10593 }),
];

describe('price book search and filters', () => {
  it('matches code, either name, part number and subcategory without accents', () => {
    expect(filterPriceBookItems(items, 'prcfd').map((i) => i.id)).toEqual(['1']);
    expect(filterPriceBookItems(items, 'serpentín').map((i) => i.id)).toEqual(['6']);
    expect(filterPriceBookItems(items, 'SERPENTIN').map((i) => i.id)).toEqual(['6']);
    expect(filterPriceBookItems(items, 'contactor').map((i) => i.id)).toEqual(['2']);
    expect(filterPriceBookItems(items, 's-00').map((i) => i.id)).toEqual(['5', '6']);
    expect(filterPriceBookItems(items, 'major comp').map((i) => i.id)).toEqual(['7']);
    expect(filterPriceBookItems(items, '')).toHaveLength(items.length);
    expect(matchesPriceBookSearch(items[0]!, '   ')).toBe(true);
  });

  it('filters by category and subcategory', () => {
    expect(filterPriceBookItems(items, '', 'material').map((i) => i.id)).toEqual(['1', '2', '3', '4']);
    expect(filterPriceBookItems(items, '', 'material', 'Contactor').map((i) => i.id)).toEqual(['2']);
    expect(filterPriceBookItems(items, 'blower', 'material').map((i) => i.id)).toEqual(['4']);
    expect(filterPriceBookItems(items, '', 'plan')).toEqual([]);
  });

  it('lists subcategories with counts, alphabetically', () => {
    expect(subcategoriesOf(items, 'material')).toEqual([
      { subcategory: 'Chemicals', count: 1 },
      { subcategory: 'Contactor', count: 1 },
      { subcategory: 'Dual run capacitor', count: 1 },
    ]);
    expect(subcategoriesOf(items, 'repair')).toEqual([
      { subcategory: 'Blower Motors', count: 1 },
      { subcategory: 'Major Components', count: 1 },
    ]);
    expect(subcategoriesOf(items, 'all')).toHaveLength(7);
  });
});

describe('groupPriceBook', () => {
  it('groups by category in the shared order, then by subcategory with the unnamed ones last', () => {
    const groups = groupPriceBook(items);
    expect(groups.map((g) => [g.category, g.count])).toEqual([
      ['diagnostic', 1],
      ['repair', 2],
      ['maintenance', 1],
      ['material', 4],
    ]);
    const material = groups.find((g) => g.category === 'material')!;
    expect(material.subgroups.map((s) => [s.subcategory, s.items.length])).toEqual([
      ['Chemicals', 1],
      ['Contactor', 1],
      ['Dual run capacitor', 1],
      [null, 1],
    ]);
    expect(material.subgroups[3]!.key).toBe('material/');
    expect(material.subgroups[0]!.key).toBe('material/Chemicals');
    expect(allGroupKeys(groups)).toContain('repair/Blower Motors');
    expect(groupPriceBook([])).toEqual([]);
  });
});

describe('marginOf', () => {
  it('is null without a cost or with a zero price (quote on site)', () => {
    expect(marginOf({ unitPriceCents: 6743, unitCostCents: 2697 })).toBeCloseTo(0.6, 2);
    expect(marginOf({ unitPriceCents: 6743, unitCostCents: null })).toBeNull();
    expect(marginOf({ unitPriceCents: 6743 })).toBeNull();
    expect(marginOf({ unitPriceCents: 0, unitCostCents: 100 })).toBeNull();
  });
});

describe('price book strings', () => {
  it('have every key in both languages with the same placeholders', () => {
    const en = Object.keys(PRICE_BOOK_STRINGS.en).sort();
    const es = Object.keys(PRICE_BOOK_STRINGS.es).sort();
    expect(es).toEqual(en);
    const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of en) {
      const k = key as keyof typeof PRICE_BOOK_STRINGS.en;
      expect(PRICE_BOOK_STRINGS.es[k].trim(), key).not.toBe('');
      expect(placeholders(PRICE_BOOK_STRINGS.es[k]), key).toEqual(placeholders(PRICE_BOOK_STRINGS.en[k]));
    }
    expect(fillString('{count} items', { count: 3 })).toBe('3 items');
    expect(fillString('{missing}', {})).toBe('{missing}');
  });
});
