import type { PriceBookItemDto } from '@ias/shared';
import type { priceBookItems } from '../../db/schema';

export type PriceBookItemRow = typeof priceBookItems.$inferSelect;

/** Costs only when the caller is the owner. */
export function toPriceBookItemDto(
  row: PriceBookItemRow,
  options: { includeCosts: boolean },
): PriceBookItemDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    nameEs: row.nameEs,
    description: row.description,
    descriptionEs: row.descriptionEs,
    category: row.category,
    unit: row.unit,
    unitPriceCents: row.unitPriceCents,
    ...(options.includeCosts ? { unitCostCents: row.unitCostCents } : {}),
    taxable: row.taxable,
    memberDiscountEligible: row.memberDiscountEligible,
    active: row.active,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
