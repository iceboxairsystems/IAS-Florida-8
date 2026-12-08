import { boolean, index, integer, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { id, timestamps } from './columns';
import { priceBookCategoryEnum } from './enums';

/**
 * Price list (420 items imported from Housecall Pro plus the business plans).
 * Costs and internal notes are owner-only and never reach customers.
 */
export const priceBookItems = pgTable(
  'price_book_items',
  {
    id: id(),
    /** Short code / SKU, unique. */
    code: text().notNull(),
    name: text().notNull(),
    nameEs: text(),
    description: text(),
    descriptionEs: text(),
    category: priceBookCategoryEnum().notNull(),
    /** Finer grouping inside the category, e.g. "Dual run capacitor" (Housecall Pro subcategory). */
    subcategory: text(),
    /** each, hour, ft, lb... */
    unit: text().notNull().default('each'),
    unitPriceCents: integer().notNull(),
    /** Owner-only. */
    unitCostCents: integer(),
    taxable: boolean().notNull().default(false),
    memberDiscountEligible: boolean().notNull().default(true),
    active: boolean().notNull().default(true),
    sortOrder: integer().notNull().default(0),
    /** Manufacturer / supplier part number (materials). */
    partNumber: text(),
    /** Id in the system the item was imported from (Housecall Pro uuid); keeps re-imports idempotent. */
    externalRef: text(),
    /** Supplier links and part sources. Staff who manage the price book only; never customers. */
    internalNotes: text(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('price_book_items_code_key').on(t.code),
    uniqueIndex('price_book_items_external_ref_key').on(t.externalRef),
    index('price_book_items_category_idx').on(t.category),
  ],
);
