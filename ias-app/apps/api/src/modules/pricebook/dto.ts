import type { PriceBookItemDto } from '@ias/shared';
import type { priceBookItems } from '../../db/schema';

export type PriceBookItemRow = typeof priceBookItems.$inferSelect;

export interface PriceBookDtoOptions {
  /** Costs only when the caller is the owner (costs.view). */
  includeCosts: boolean;
  /** Internal notes (supplier links) only for staff who manage the price book or see costs. */
  includeInternalNotes?: boolean;
}

/** Costs only when the caller is the owner; internal notes never reach technicians or customers. */
export function toPriceBookItemDto(row: PriceBookItemRow, options: PriceBookDtoOptions): PriceBookItemDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    nameEs: row.nameEs,
    description: row.description,
    descriptionEs: row.descriptionEs,
    category: row.category,
    subcategory: row.subcategory,
    unit: row.unit,
    unitPriceCents: row.unitPriceCents,
    ...(options.includeCosts ? { unitCostCents: row.unitCostCents } : {}),
    taxable: row.taxable,
    memberDiscountEligible: row.memberDiscountEligible,
    active: row.active,
    sortOrder: row.sortOrder,
    partNumber: row.partNumber,
    ...(options.includeInternalNotes ? { internalNotes: row.internalNotes } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
