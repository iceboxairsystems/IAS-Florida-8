/**
 * API contract: price book (420 items imported from Housecall Pro plus the
 * business plans). Costs are owner-only: the API leaves `unitCostCents` out of
 * every response unless the caller is the owner. Internal notes (supplier
 * links, part sources) only reach staff who manage the price book.
 */
import { z } from 'zod';
import { PRICE_BOOK_CATEGORIES, type PriceBookCategory } from '../enums';
import { centsSchema, pageQuerySchema } from './common';

/** Columns of the price book spreadsheet (import and export use the same layout). */
export const PRICE_BOOK_CSV_COLUMNS = [
  'code',
  'name',
  'name_es',
  'category',
  'unit',
  'price',
  'cost',
  'taxable',
  'member_discount_eligible',
  'active',
  'subcategory',
  'part_number',
] as const;
export type PriceBookCsvColumn = (typeof PRICE_BOOK_CSV_COLUMNS)[number];

/** Columns that must be present in an imported file. */
export const PRICE_BOOK_CSV_REQUIRED_COLUMNS: readonly PriceBookCsvColumn[] = [
  'code',
  'name',
  'category',
  'price',
];

/** Codes: letters, digits and . _ - / # (spaces allowed inside), up to 40 characters. */
export const priceBookCodeSchema = z
  .string()
  .trim()
  .min(1, 'Enter a code')
  .max(40, 'Use at most 40 characters')
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} ._\-/#]*$/u, 'Use letters, numbers and . _ - / # only');

const nameSchema = z.string().trim().min(1, 'Enter a name').max(200);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === '' ? null : v));

export const createPriceBookItemSchema = z.object({
  code: priceBookCodeSchema,
  name: nameSchema,
  nameEs: optionalText(200),
  description: optionalText(2000),
  descriptionEs: optionalText(2000),
  category: z.enum(PRICE_BOOK_CATEGORIES),
  subcategory: optionalText(80),
  unit: z.string().trim().min(1).max(20).default('each'),
  unitPriceCents: centsSchema,
  /** Owner-only. */
  unitCostCents: centsSchema.nullable().optional(),
  taxable: z.boolean().default(false),
  memberDiscountEligible: z.boolean().default(true),
  active: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(100_000).default(0),
  partNumber: optionalText(80),
  /** Supplier links and part sources; never shown to customers. */
  internalNotes: optionalText(2000),
});
export type CreatePriceBookItemInput = z.input<typeof createPriceBookItemSchema>;

export const updatePriceBookItemSchema = z
  .object({
    code: priceBookCodeSchema,
    name: nameSchema,
    nameEs: optionalText(200),
    description: optionalText(2000),
    descriptionEs: optionalText(2000),
    category: z.enum(PRICE_BOOK_CATEGORIES),
    subcategory: optionalText(80),
    unit: z.string().trim().min(1).max(20),
    unitPriceCents: centsSchema,
    unitCostCents: centsSchema.nullable(),
    taxable: z.boolean(),
    memberDiscountEligible: z.boolean(),
    active: z.boolean(),
    sortOrder: z.number().int().min(0).max(100_000),
    partNumber: optionalText(80),
    internalNotes: optionalText(2000),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdatePriceBookItemInput = z.input<typeof updatePriceBookItemSchema>;

export const priceBookListQuerySchema = pageQuerySchema.extend({
  /** The whole list (~288 items) fits in a few pages; the technician app caches it. */
  limit: z.coerce.number().int().min(1).max(500).default(100),
  category: z.enum(PRICE_BOOK_CATEGORIES).optional(),
  /** Default: active items only. "all" returns both. */
  active: z.enum(['true', 'false', 'all']).default('true'),
});
export type PriceBookListQuery = z.input<typeof priceBookListQuerySchema>;

/** Import a spreadsheet saved as CSV. Nothing is written when any row has an error. */
export const priceBookImportSchema = z.object({
  csv: z.string().min(1, 'The file is empty').max(900_000, 'The file is too large (max 900 KB)'),
  /** Preview only: validate and show what would change without saving. */
  dryRun: z.boolean().default(false),
});
export type PriceBookImportInput = z.input<typeof priceBookImportSchema>;

export const priceBookExportQuerySchema = z.object({
  active: z.enum(['true', 'false', 'all']).default('all'),
});

export interface PriceBookItemDto {
  id: string;
  code: string;
  name: string;
  nameEs: string | null;
  description: string | null;
  descriptionEs: string | null;
  category: PriceBookCategory;
  /** Finer grouping inside the category ("Dual run capacitor", "Coils"); null when none. */
  subcategory: string | null;
  unit: string;
  unitPriceCents: number;
  /** Present only for the owner. */
  unitCostCents?: number | null;
  taxable: boolean;
  memberDiscountEligible: boolean;
  active: boolean;
  sortOrder: number;
  /** Manufacturer / supplier part number (materials). */
  partNumber: string | null;
  /** Present only for staff who manage the price book (owner). Never in customer responses. */
  internalNotes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type PriceBookImportAction = 'create' | 'update' | 'unchanged' | 'error';

export interface PriceBookImportRowResult {
  /** 1-based line number in the file, counting the header as line 1. */
  row: number;
  code: string;
  action: PriceBookImportAction;
  name: string | null;
  unitPriceCents: number | null;
  /** Fields that would change (updates only). */
  changes: string[];
  errors: string[];
}

export interface PriceBookImportResult {
  dryRun: boolean;
  /** True when the changes were saved (not a dry run and no errors). */
  applied: boolean;
  totalRows: number;
  created: number;
  updated: number;
  unchanged: number;
  errorCount: number;
  /** Problems with the file itself (missing columns, broken quotes). */
  fileErrors: string[];
  rows: PriceBookImportRowResult[];
}
