/**
 * Pure helpers for the price book screens (unit-tested in model.test.ts):
 * search, filtering and grouping by category then subcategory.
 */
import { PRICE_BOOK_CATEGORIES, type PriceBookCategory, type PriceBookItemDto } from '@ias/shared';
import { normalizeSearch } from '@ias/ui';

export type CategoryFilter = PriceBookCategory | 'all';
/** A subcategory name, or 'all'. */
export type SubcategoryFilter = string;

/** Accent-insensitive match on code, both names, part number and subcategory. */
export function matchesPriceBookSearch(item: PriceBookItemDto, query: string): boolean {
  const q = normalizeSearch(query);
  if (!q) return true;
  return [item.code, item.name, item.nameEs ?? '', item.partNumber ?? '', item.subcategory ?? ''].some((text) =>
    normalizeSearch(text).includes(q),
  );
}

/** Items that match the search text, the category and (optionally) the subcategory. */
export function filterPriceBookItems(
  items: readonly PriceBookItemDto[],
  query: string,
  category: CategoryFilter = 'all',
  subcategory: SubcategoryFilter = 'all',
): PriceBookItemDto[] {
  return items.filter(
    (item) =>
      (category === 'all' || item.category === category) &&
      (subcategory === 'all' || (item.subcategory ?? '') === subcategory) &&
      matchesPriceBookSearch(item, query),
  );
}

export interface PriceBookSubgroup {
  /** "<category>/<subcategory>", stable for collapse state. */
  key: string;
  /** Null for items without a subcategory (listed last). */
  subcategory: string | null;
  items: PriceBookItemDto[];
}

export interface PriceBookGroup {
  category: PriceBookCategory;
  count: number;
  subgroups: PriceBookSubgroup[];
}

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/**
 * Groups items by category (in PRICE_BOOK_CATEGORIES order) and then by
 * subcategory (alphabetical, items without one last). Item order within a
 * subgroup is the API order (sort order, then name).
 */
export function groupPriceBook(items: readonly PriceBookItemDto[]): PriceBookGroup[] {
  const groups: PriceBookGroup[] = [];
  for (const category of PRICE_BOOK_CATEGORIES) {
    const inCategory = items.filter((item) => item.category === category);
    if (inCategory.length === 0) continue;
    const bySub = new Map<string | null, PriceBookItemDto[]>();
    for (const item of inCategory) {
      const key = item.subcategory?.trim() || null;
      const list = bySub.get(key);
      if (list) list.push(item);
      else bySub.set(key, [item]);
    }
    const named = [...bySub.keys()].filter((k): k is string => k !== null).sort((a, b) => collator.compare(a, b));
    const ordered: (string | null)[] = bySub.has(null) ? [...named, null] : named;
    groups.push({
      category,
      count: inCategory.length,
      subgroups: ordered.map((sub) => ({ key: `${category}/${sub ?? ''}`, subcategory: sub, items: bySub.get(sub)! })),
    });
  }
  return groups;
}

/** Subcategories present in a category (or everywhere), alphabetical, with counts. Items without one are not listed. */
export function subcategoriesOf(
  items: readonly PriceBookItemDto[],
  category: CategoryFilter,
): { subcategory: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (category !== 'all' && item.category !== category) continue;
    const sub = item.subcategory?.trim();
    if (!sub) continue;
    counts.set(sub, (counts.get(sub) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => collator.compare(a, b))
    .map(([subcategory, count]) => ({ subcategory, count }));
}

/** Margin as a fraction (0.42 = 42%), or null when the cost is unknown or the price is 0 (quote on site). */
export function marginOf(item: Pick<PriceBookItemDto, 'unitPriceCents' | 'unitCostCents'>): number | null {
  if (item.unitCostCents == null || item.unitPriceCents <= 0) return null;
  return (item.unitPriceCents - item.unitCostCents) / item.unitPriceCents;
}

/** Keys of the groups and subgroups, for "collapse all". */
export function allGroupKeys(groups: readonly PriceBookGroup[]): string[] {
  return groups.flatMap((g) => [g.category, ...g.subgroups.map((s) => s.key)]);
}
