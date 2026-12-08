/**
 * Price book: the list of services, repairs and materials with their prices.
 * Owner manages it (create, edit, deactivate, spreadsheet import/export);
 * everyone else only reads it, without costs.
 */
import { and, asc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import type {
  createPriceBookItemSchema,
  priceBookListQuerySchema,
  updatePriceBookItemSchema,
} from '@ias/shared';
import {
  PRICE_BOOK_CATEGORIES,
  PRICE_BOOK_CSV_COLUMNS,
  PRICE_BOOK_CSV_REQUIRED_COLUMNS,
  parseMoneyToCents,
  priceBookCodeSchema,
  type ManualLineKind,
  type Page,
  type PriceBookCategory,
  type PriceBookImportResult,
  type PriceBookImportRowResult,
  type PriceBookItemDto,
} from '@ias/shared';
import type { z } from 'zod';
import type { DbOrTx } from '../../db/client';
import { priceBookItems } from '../../db/schema';
import { conflict, notFound } from '../../lib/errors';
import { CsvParseError, centsToDollars, parseCsv, toCsv, type CsvCell } from '../reports/csv';
import { toPriceBookItemDto, type PriceBookDtoOptions, type PriceBookItemRow } from './dto';

type ListQuery = z.output<typeof priceBookListQuerySchema>;
type CreateInput = z.output<typeof createPriceBookItemSchema>;
type UpdateInput = z.output<typeof updatePriceBookItemSchema>;

/** Escapes LIKE wildcards in user search text. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

/** The kind of estimate line a price book item becomes. */
export function lineKindForItem(item: Pick<PriceBookItemRow, 'category' | 'unit'>): ManualLineKind {
  const unit = item.unit.trim().toLowerCase();
  if (
    unit === 'hour' ||
    unit === 'hours' ||
    unit === 'hr' ||
    unit === 'hrs' ||
    unit === 'hora' ||
    unit === 'horas'
  )
    return 'labor';
  if (item.category === 'material') return 'material';
  if (item.category === 'installation') return 'equipment';
  return 'service';
}

export async function listPriceBook(
  db: DbOrTx,
  query: ListQuery,
  options: PriceBookDtoOptions,
): Promise<Page<PriceBookItemDto>> {
  const conditions: SQL[] = [];
  if (query.active !== 'all') conditions.push(eq(priceBookItems.active, query.active === 'true'));
  if (query.category) conditions.push(eq(priceBookItems.category, query.category));
  if (query.q) {
    const pattern = likePattern(query.q);
    conditions.push(
      or(
        ilike(priceBookItems.code, pattern),
        ilike(priceBookItems.name, pattern),
        ilike(priceBookItems.nameEs, pattern),
        ilike(priceBookItems.partNumber, pattern),
        ilike(priceBookItems.subcategory, pattern),
      )!,
    );
  }
  const offset = query.cursor && /^\d{1,6}$/.test(query.cursor) ? Number(query.cursor) : 0;
  const rows = await db
    .select()
    .from(priceBookItems)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(
      asc(priceBookItems.category),
      asc(priceBookItems.sortOrder),
      asc(priceBookItems.name),
      asc(priceBookItems.id),
    )
    .limit(query.limit + 1)
    .offset(offset);
  const hasMore = rows.length > query.limit;
  return {
    items: rows.slice(0, query.limit).map((r) => toPriceBookItemDto(r, options)),
    nextCursor: hasMore ? String(offset + query.limit) : null,
  };
}

export async function getPriceBookItemRow(db: DbOrTx, id: string): Promise<PriceBookItemRow> {
  const [row] = await db.select().from(priceBookItems).where(eq(priceBookItems.id, id));
  if (!row) throw notFound('Price book item');
  return row;
}

async function assertCodeFree(db: DbOrTx, code: string, exceptId?: string): Promise<void> {
  const [existing] = await db
    .select({ id: priceBookItems.id })
    .from(priceBookItems)
    .where(sql`lower(${priceBookItems.code}) = lower(${code})`);
  if (existing && existing.id !== exceptId)
    throw conflict(`Another item already uses the code ${code}`);
}

export async function createPriceBookItem(
  db: DbOrTx,
  input: CreateInput,
): Promise<PriceBookItemRow> {
  await assertCodeFree(db, input.code);
  const [row] = await db
    .insert(priceBookItems)
    .values({
      code: input.code,
      name: input.name,
      nameEs: input.nameEs ?? null,
      description: input.description ?? null,
      descriptionEs: input.descriptionEs ?? null,
      category: input.category,
      subcategory: input.subcategory ?? null,
      unit: input.unit,
      unitPriceCents: input.unitPriceCents,
      unitCostCents: input.unitCostCents ?? null,
      taxable: input.taxable,
      memberDiscountEligible: input.memberDiscountEligible,
      active: input.active,
      sortOrder: input.sortOrder,
      partNumber: input.partNumber ?? null,
      internalNotes: input.internalNotes ?? null,
    })
    .returning();
  return row!;
}

export async function updatePriceBookItem(
  db: DbOrTx,
  id: string,
  input: UpdateInput,
): Promise<PriceBookItemRow> {
  await getPriceBookItemRow(db, id);
  if (input.code !== undefined) await assertCodeFree(db, input.code, id);
  const patch: Partial<typeof priceBookItems.$inferInsert> = {};
  for (const [key, value] of Object.entries(input) as [keyof UpdateInput, unknown][]) {
    if (value !== undefined) (patch as Record<string, unknown>)[key] = value;
  }
  const [row] = await db
    .update(priceBookItems)
    .set(patch)
    .where(eq(priceBookItems.id, id))
    .returning();
  return row!;
}

/** Items are never deleted (estimates and invoices point to them); they are deactivated. */
export async function deactivatePriceBookItem(db: DbOrTx, id: string): Promise<PriceBookItemRow> {
  await getPriceBookItemRow(db, id);
  const [row] = await db
    .update(priceBookItems)
    .set({ active: false })
    .where(eq(priceBookItems.id, id))
    .returning();
  return row!;
}

// ---------------------------------------------------------------------------
// Spreadsheet import / export
// ---------------------------------------------------------------------------

type ImportColumn =
  | (typeof PRICE_BOOK_CSV_COLUMNS)[number]
  | 'description'
  | 'description_es'
  | 'internal_notes';

/** Header names accepted for each column (English and Spanish spreadsheets). */
const COLUMN_ALIASES: Record<ImportColumn, string[]> = {
  code: ['code', 'sku', 'codigo', 'item_code'],
  name: ['name', 'nombre', 'name_en'],
  name_es: ['name_es', 'nombre_es', 'spanish_name', 'nombre_en_espanol'],
  category: ['category', 'categoria'],
  unit: ['unit', 'unidad'],
  price: ['price', 'precio', 'unit_price', 'precio_unitario'],
  cost: ['cost', 'costo', 'unit_cost', 'costo_unitario'],
  taxable: ['taxable', 'tax', 'impuesto', 'paga_impuesto'],
  member_discount_eligible: [
    'member_discount_eligible',
    'member_discount',
    'descuento_miembro',
    'descuento_de_miembro',
  ],
  active: ['active', 'activo'],
  subcategory: ['subcategory', 'subcategoria', 'sub_category', 'subcategory_1'],
  part_number: ['part_number', 'part_no', 'part', 'numero_de_parte', 'num_parte', 'parte'],
  description: ['description', 'descripcion'],
  description_es: ['description_es', 'descripcion_es'],
  internal_notes: ['internal_notes', 'notas_internas', 'notes', 'notas'],
};

const CATEGORY_ALIASES: Record<string, PriceBookCategory> = {
  diagnostico: 'diagnostic',
  reparacion: 'repair',
  reparaciones: 'repair',
  mantenimiento: 'maintenance',
  instalacion: 'installation',
  instalaciones: 'installation',
  ductos: 'ductwork',
  ducto: 'ductwork',
  ducts: 'ductwork',
  drenaje: 'drainage',
  drenajes: 'drainage',
  drain: 'drainage',
  calidad_del_aire: 'air_quality',
  calidad_de_aire: 'air_quality',
  iaq: 'air_quality',
  termostato: 'thermostat',
  termostatos: 'thermostat',
  materiales: 'material',
  materials: 'material',
  parts: 'material',
  part: 'material',
  partes: 'material',
  piezas: 'material',
  membresia: 'plan',
  membresias: 'plan',
  plans: 'plan',
  comercial: 'commercial',
  otro: 'other',
  otros: 'other',
};

const TRUE_VALUES = new Set(['true', 'yes', 'y', '1', 'si', 'x', 't', 'verdadero']);
const FALSE_VALUES = new Set(['false', 'no', 'n', '0', 'f', 'falso']);

/** "Calidad del Aire" -> "calidad_del_aire" (accents removed). */
function normalizeKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s\-/().]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function parseCategory(value: string): PriceBookCategory | null {
  const key = normalizeKey(value);
  if ((PRICE_BOOK_CATEGORIES as readonly string[]).includes(key)) return key as PriceBookCategory;
  return CATEGORY_ALIASES[key] ?? null;
}

function parseBool(value: string): boolean | null {
  const key = normalizeKey(value);
  if (TRUE_VALUES.has(key)) return true;
  if (FALSE_VALUES.has(key)) return false;
  return null;
}

interface ImportFields {
  code: string;
  name: string;
  nameEs?: string | null;
  description?: string | null;
  descriptionEs?: string | null;
  category: PriceBookCategory;
  subcategory?: string | null;
  unit?: string;
  unitPriceCents: number;
  unitCostCents?: number | null;
  taxable?: boolean;
  memberDiscountEligible?: boolean;
  active?: boolean;
  partNumber?: string | null;
  internalNotes?: string | null;
}

const MAX_IMPORT_ROWS = 5000;
const MAX_CENTS = 100_000_000;

const FIELD_LABELS: Record<string, string> = {
  code: 'code',
  name: 'name',
  nameEs: 'name_es',
  description: 'description',
  descriptionEs: 'description_es',
  category: 'category',
  unit: 'unit',
  unitPriceCents: 'price',
  unitCostCents: 'cost',
  taxable: 'taxable',
  memberDiscountEligible: 'member_discount_eligible',
  active: 'active',
  subcategory: 'subcategory',
  partNumber: 'part_number',
  internalNotes: 'internal_notes',
};

/**
 * Reads a price list saved as CSV and creates or updates items by code.
 * Running the same file twice changes nothing the second time. Nothing is
 * written when any row has an error, so a bad file never half-applies.
 */
export async function importPriceBook(
  db: DbOrTx,
  csv: string,
  dryRun: boolean,
): Promise<PriceBookImportResult> {
  const result: PriceBookImportResult = {
    dryRun,
    applied: false,
    totalRows: 0,
    created: 0,
    updated: 0,
    unchanged: 0,
    errorCount: 0,
    fileErrors: [],
    rows: [],
  };

  let records: { line: number; fields: string[] }[];
  try {
    records = parseCsv(csv).records;
  } catch (err) {
    if (err instanceof CsvParseError) {
      result.fileErrors.push(err.message);
      return result;
    }
    throw err;
  }
  if (records.length === 0) {
    result.fileErrors.push('The file is empty');
    return result;
  }

  // Map header names to columns.
  const header = records[0]!.fields.map(normalizeKey);
  const columnIndex = new Map<ImportColumn, number>();
  header.forEach((name, index) => {
    for (const [column, aliases] of Object.entries(COLUMN_ALIASES) as [ImportColumn, string[]][]) {
      if (aliases.includes(name)) {
        if (columnIndex.has(column))
          result.fileErrors.push(`The column "${column}" appears more than once`);
        else columnIndex.set(column, index);
      }
    }
  });
  const missing = PRICE_BOOK_CSV_REQUIRED_COLUMNS.filter((c) => !columnIndex.has(c));
  if (missing.length) {
    result.fileErrors.push(
      `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Expected columns: ${PRICE_BOOK_CSV_COLUMNS.join(', ')}`,
    );
  }
  const dataRecords = records.slice(1);
  if (dataRecords.length > MAX_IMPORT_ROWS)
    result.fileErrors.push(`The file has more than ${MAX_IMPORT_ROWS} rows`);
  if (result.fileErrors.length) return result;

  const existing = await db.select().from(priceBookItems);
  const byCode = new Map(existing.map((row) => [row.code.toLowerCase(), row]));
  const seen = new Map<string, number>();

  const planned: {
    row: PriceBookImportRowResult;
    fields: ImportFields;
    existing: PriceBookItemRow | null;
  }[] = [];

  for (const record of dataRecords) {
    const errors: string[] = [];
    const cell = (column: ImportColumn): string | undefined => {
      const index = columnIndex.get(column);
      if (index === undefined) return undefined;
      return (record.fields[index] ?? '').trim();
    };
    if (
      record.fields.length > header.length &&
      record.fields.slice(header.length).some((v) => v.trim() !== '')
    ) {
      errors.push('This row has more values than the header has columns');
    }

    const rawCode = cell('code') ?? '';
    const codeCheck = priceBookCodeSchema.safeParse(rawCode);
    const code = codeCheck.success ? codeCheck.data : rawCode;
    if (!codeCheck.success) errors.push(`code: ${codeCheck.error.issues[0]?.message ?? 'invalid'}`);
    else {
      const previous = seen.get(code.toLowerCase());
      if (previous !== undefined)
        errors.push(`code: ${code} is repeated (also on line ${previous})`);
      else seen.set(code.toLowerCase(), record.line);
    }

    const name = cell('name') ?? '';
    if (!name) errors.push('name: required');
    else if (name.length > 200) errors.push('name: at most 200 characters');

    const categoryRaw = cell('category') ?? '';
    const category = categoryRaw ? parseCategory(categoryRaw) : null;
    if (!categoryRaw) errors.push('category: required');
    else if (!category)
      errors.push(`category: "${categoryRaw}" is not one of ${PRICE_BOOK_CATEGORIES.join(', ')}`);

    const priceRaw = cell('price') ?? '';
    const price = priceRaw ? parseMoneyToCents(priceRaw) : null;
    if (!priceRaw) errors.push('price: required');
    else if (price === null || price > MAX_CENTS)
      errors.push(`price: "${priceRaw}" is not a valid amount`);

    const fields: ImportFields = {
      code,
      name,
      category: category ?? 'other',
      unitPriceCents: price ?? 0,
    };

    const nameEs = cell('name_es');
    if (nameEs !== undefined) {
      if (nameEs.length > 200) errors.push('name_es: at most 200 characters');
      fields.nameEs = nameEs || null;
    }
    const description = cell('description');
    if (description !== undefined) fields.description = description || null;
    const descriptionEs = cell('description_es');
    if (descriptionEs !== undefined) fields.descriptionEs = descriptionEs || null;
    const subcategory = cell('subcategory');
    if (subcategory !== undefined) {
      if (subcategory.length > 80) errors.push('subcategory: at most 80 characters');
      fields.subcategory = subcategory || null;
    }
    const partNumber = cell('part_number');
    if (partNumber !== undefined) {
      if (partNumber.length > 80) errors.push('part_number: at most 80 characters');
      fields.partNumber = partNumber || null;
    }
    const internalNotes = cell('internal_notes');
    if (internalNotes !== undefined) {
      if (internalNotes.length > 2000) errors.push('internal_notes: at most 2000 characters');
      fields.internalNotes = internalNotes || null;
    }
    const unit = cell('unit');
    if (unit !== undefined) {
      if (unit.length > 20) errors.push('unit: at most 20 characters');
      fields.unit = unit || 'each';
    }
    const costRaw = cell('cost');
    if (costRaw !== undefined) {
      if (costRaw === '') fields.unitCostCents = null;
      else {
        const cost = parseMoneyToCents(costRaw);
        if (cost === null || cost > MAX_CENTS)
          errors.push(`cost: "${costRaw}" is not a valid amount`);
        else fields.unitCostCents = cost;
      }
    }
    for (const [column, key] of [
      ['taxable', 'taxable'],
      ['member_discount_eligible', 'memberDiscountEligible'],
      ['active', 'active'],
    ] as const) {
      const raw = cell(column);
      if (raw === undefined || raw === '') continue;
      const value = parseBool(raw);
      if (value === null) errors.push(`${column}: "${raw}" should be yes or no`);
      else fields[key] = value;
    }

    const current = codeCheck.success ? (byCode.get(code.toLowerCase()) ?? null) : null;
    const row: PriceBookImportRowResult = {
      row: record.line,
      code,
      action: 'error',
      name: name || null,
      unitPriceCents: price,
      changes: [],
      errors,
    };
    if (errors.length === 0) {
      if (!current) row.action = 'create';
      else {
        row.changes = diffFields(current, fields);
        row.action = row.changes.length ? 'update' : 'unchanged';
      }
    }
    result.rows.push(row);
    planned.push({ row, fields, existing: current });
  }

  result.totalRows = result.rows.length;
  result.errorCount = result.rows.filter((r) => r.action === 'error').length;
  result.created = result.rows.filter((r) => r.action === 'create').length;
  result.updated = result.rows.filter((r) => r.action === 'update').length;
  result.unchanged = result.rows.filter((r) => r.action === 'unchanged').length;

  if (dryRun || result.errorCount > 0) return result;

  await db.transaction(async (tx) => {
    for (const { row, fields, existing: current } of planned) {
      if (row.action === 'create') {
        await tx.insert(priceBookItems).values({
          code: fields.code,
          name: fields.name,
          nameEs: fields.nameEs ?? null,
          description: fields.description ?? null,
          descriptionEs: fields.descriptionEs ?? null,
          category: fields.category,
          subcategory: fields.subcategory ?? null,
          unit: fields.unit ?? 'each',
          unitPriceCents: fields.unitPriceCents,
          unitCostCents: fields.unitCostCents ?? null,
          taxable: fields.taxable ?? false,
          memberDiscountEligible: fields.memberDiscountEligible ?? true,
          active: fields.active ?? true,
          partNumber: fields.partNumber ?? null,
          internalNotes: fields.internalNotes ?? null,
        });
      } else if (row.action === 'update' && current) {
        await tx
          .update(priceBookItems)
          .set(fieldsToPatch(fields))
          .where(eq(priceBookItems.id, current.id));
      }
    }
  });
  result.applied = true;
  return result;
}

function fieldsToPatch(fields: ImportFields): Partial<typeof priceBookItems.$inferInsert> {
  const patch: Partial<typeof priceBookItems.$inferInsert> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) (patch as Record<string, unknown>)[key] = value;
  }
  return patch;
}

function diffFields(current: PriceBookItemRow, fields: ImportFields): string[] {
  const changes: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    const before = (current as unknown as Record<string, unknown>)[key];
    if (before !== value) changes.push(FIELD_LABELS[key] ?? key);
  }
  return changes;
}

/**
 * The whole price book as a spreadsheet, in the same layout the import reads.
 * Costs and internal notes are columns only for staff allowed to see them.
 */
export async function exportPriceBookCsv(
  db: DbOrTx,
  options: PriceBookDtoOptions & { active: 'true' | 'false' | 'all'; timeZone: string },
): Promise<string> {
  const rows = await db
    .select()
    .from(priceBookItems)
    .where(
      options.active === 'all' ? undefined : eq(priceBookItems.active, options.active === 'true'),
    )
    .orderBy(asc(priceBookItems.category), asc(priceBookItems.sortOrder), asc(priceBookItems.name));
  const columns = [
    ...PRICE_BOOK_CSV_COLUMNS.filter((c) => options.includeCosts || c !== 'cost'),
    'description',
    'description_es',
    ...(options.includeInternalNotes ? ['internal_notes'] : []),
  ];
  const data: CsvCell[][] = rows.map((r) => {
    const values: Record<string, CsvCell> = {
      code: r.code,
      name: r.name,
      name_es: r.nameEs,
      category: r.category,
      unit: r.unit,
      price: centsToDollars(r.unitPriceCents),
      cost: centsToDollars(r.unitCostCents),
      taxable: r.taxable,
      member_discount_eligible: r.memberDiscountEligible,
      active: r.active,
      subcategory: r.subcategory,
      part_number: r.partNumber,
      description: r.description,
      description_es: r.descriptionEs,
      internal_notes: r.internalNotes,
    };
    return columns.map((c) => values[c]);
  });
  return toCsv(columns, data, { timeZone: options.timeZone });
}
