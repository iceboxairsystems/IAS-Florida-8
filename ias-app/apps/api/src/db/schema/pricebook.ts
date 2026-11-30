import { boolean, index, integer, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { id, timestamps } from './columns';
import { priceBookCategoryEnum } from './enums';

/** Price list (about 288 items today). Costs are owner-only. */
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
    /** each, hour, ft, lb... */
    unit: text().notNull().default('each'),
    unitPriceCents: integer().notNull(),
    /** Owner-only. */
    unitCostCents: integer(),
    taxable: boolean().notNull().default(false),
    memberDiscountEligible: boolean().notNull().default(true),
    active: boolean().notNull().default(true),
    sortOrder: integer().notNull().default(0),
    ...timestamps(),
  },
  (t) => [uniqueIndex('price_book_items_code_key').on(t.code), index('price_book_items_category_idx').on(t.category)],
);
