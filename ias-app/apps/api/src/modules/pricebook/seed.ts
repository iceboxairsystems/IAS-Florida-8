/**
 * Price book seed. Owner: money agent.
 * Cross-module contract: called by src/db/seed.ts and by the provisioning
 * script. Two steps:
 *
 * 1. seedPriceBook: the plans and services the business defined (Deep Freeze,
 *    Glacier, Cold Snap, the residential diagnostic) plus a small starter set,
 *    inserted once by code. Items that already exist are left exactly as they
 *    are, so running it again never overwrites prices the owner changed.
 * 2. seedPriceBookFromHousecall: the company's real list exported from
 *    Housecall Pro (132 services + 288 materials, with costs). The CSV files
 *    hold costs and are not in the repository: they are read from
 *    src/db/seed-data/housecall (or PRICEBOOK_DIR); the Spanish names live in
 *    translations.json next to them and are committed. Upserts by Housecall
 *    uuid (external_ref): a re-run only adds missing items unless `force` is
 *    set, which refreshes everything from the files. It also retires the
 *    starter placeholders the real list supersedes and, while the fee settings
 *    are still at their defaults, saves the fees the list implies.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq, inArray, isNull, notExists, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DEFAULT_SETTINGS, type BusinessSettings, type PriceBookCategory } from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import { businessSettings, estimateLines, invoiceLines, priceBookItems } from '../../db/schema';
import {
  convertHousecall,
  housecallDerivedSettings,
  parseHousecallMaterials,
  parseHousecallServices,
  type HousecallDerivedSettings,
  type HousecallItem,
  type HousecallTranslations,
} from './housecall';

interface SeedItem {
  code: string;
  name: string;
  nameEs: string;
  description?: string;
  descriptionEs?: string;
  category: PriceBookCategory;
  unit: string;
  unitPriceCents: number;
  taxable: boolean;
  memberDiscountEligible: boolean;
  sortOrder: number;
}

/** Plans and services defined in the client's specification and website terms. */
export const BUSINESS_ITEMS: SeedItem[] = [
  {
    code: 'DIAG-RES',
    name: 'Residential diagnostic visit',
    nameEs: 'Visita de diagnóstico residencial',
    description:
      'Waived when you approve the work and we complete it. Active Deep Freeze members are not charged. Added automatically to the invoice when it applies.',
    descriptionEs:
      'Sin cargo si aprueba el trabajo y lo completamos. Los miembros activos de Deep Freeze no lo pagan. Se agrega solo a la factura cuando corresponde.',
    category: 'diagnostic',
    unit: 'visit',
    unitPriceCents: DEFAULT_SETTINGS.diagnosticFeeCents,
    taxable: DEFAULT_SETTINGS.diagnosticFeeTaxable,
    memberDiscountEligible: false,
    sortOrder: 10,
  },
  {
    code: 'COLD-SNAP',
    name: 'Cold Snap deep cleaning',
    nameEs: 'Cold Snap: lavado profundo del equipo',
    description: 'One-time deep cleaning of the system.',
    descriptionEs: 'Lavado profundo del equipo, una sola vez.',
    category: 'maintenance',
    unit: 'each',
    unitPriceCents: 50_000,
    taxable: false,
    memberDiscountEligible: false,
    sortOrder: 10,
  },
  {
    code: 'DEEP-FREEZE',
    name: 'Deep Freeze membership (monthly)',
    nameEs: 'Membresía Deep Freeze (mensual)',
    description:
      'Two maintenance visits a year, 10% off repairs, no diagnostic fee. Covers one system.',
    descriptionEs:
      'Dos mantenimientos al año, 10% en reparaciones, sin cargo de diagnóstico. Cubre un equipo.',
    category: 'plan',
    unit: 'month',
    unitPriceCents: DEFAULT_SETTINGS.deepFreezeMonthlyCents,
    taxable: false,
    memberDiscountEligible: false,
    sortOrder: 10,
  },
  {
    code: 'DEEP-FREEZE-ADD',
    name: 'Deep Freeze additional system (monthly)',
    nameEs: 'Deep Freeze, equipo adicional (mensual)',
    description: 'Each additional AC or heat pump at the same property.',
    descriptionEs:
      'Cada equipo adicional (aire acondicionado o bomba de calor) en la misma propiedad.',
    category: 'plan',
    unit: 'month',
    unitPriceCents: 2_500,
    taxable: false,
    memberDiscountEligible: false,
    sortOrder: 20,
  },
  {
    code: 'GLACIER',
    name: 'Glacier commercial maintenance (quarterly)',
    nameEs: 'Glacier: mantenimiento comercial trimestral',
    description:
      'Fan coils, air handlers, chillers and towers. Price, visits and response times are set in the written agreement (quote).',
    descriptionEs:
      'Fan coils, manejadoras, chillers y torres. El precio, las visitas y los tiempos de respuesta van según el contrato escrito (cotización).',
    category: 'commercial',
    unit: 'agreement',
    unitPriceCents: 0,
    taxable: false,
    memberDiscountEligible: false,
    sortOrder: 10,
  },
];

/**
 * Common repairs and materials for a database without the Housecall Pro
 * export. seedPriceBookFromHousecall retires them (active = false) once the
 * real list is in, unless an estimate or invoice line already points at them.
 */
export const STARTER_ITEMS: SeedItem[] = [
  {
    code: 'CAP-DUAL',
    name: 'Dual run capacitor replacement (up to 45/5 µF)',
    nameEs: 'Cambio de capacitor doble (hasta 45/5 µF)',
    category: 'repair',
    unit: 'each',
    unitPriceCents: 28_500,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 10,
  },
  {
    code: 'CONTACTOR',
    name: 'Contactor replacement (single or double pole, 30 A)',
    nameEs: 'Cambio de contactor (uno o dos polos, 30 A)',
    category: 'repair',
    unit: 'each',
    unitPriceCents: 24_500,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 20,
  },
  {
    code: 'BLOWER-MOTOR',
    name: 'Blower motor replacement (PSC, up to 1/2 HP)',
    nameEs: 'Cambio de motor del ventilador (PSC, hasta 1/2 HP)',
    category: 'repair',
    unit: 'each',
    unitPriceCents: 65_000,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 30,
  },
  {
    code: 'LABOR-HR',
    name: 'Labor (per hour)',
    nameEs: 'Mano de obra (por hora)',
    category: 'repair',
    unit: 'hour',
    unitPriceCents: 12_500,
    taxable: false,
    memberDiscountEligible: true,
    sortOrder: 90,
  },
  {
    code: 'DRAIN-FLUSH',
    name: 'Condensate drain line flush and treatment',
    nameEs: 'Limpieza y tratamiento de la línea de drenaje',
    category: 'drainage',
    unit: 'each',
    unitPriceCents: 14_900,
    taxable: false,
    memberDiscountEligible: true,
    sortOrder: 10,
  },
  {
    code: 'COND-PUMP',
    name: 'Condensate pump replacement',
    nameEs: 'Cambio de bomba de condensado',
    category: 'drainage',
    unit: 'each',
    unitPriceCents: 32_500,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 20,
  },
  {
    code: 'R410A-LB',
    name: 'Refrigerant R-410A (per lb)',
    nameEs: 'Refrigerante R-410A (por libra)',
    category: 'material',
    unit: 'lb',
    unitPriceCents: 9_500,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 10,
  },
  {
    code: 'FILTER-1IN',
    name: 'Air filter, 1 inch (standard size)',
    nameEs: 'Filtro de aire de 1 pulgada (medida estándar)',
    category: 'material',
    unit: 'each',
    unitPriceCents: 2_500,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 20,
  },
  {
    code: 'TSTAT-PROG',
    name: 'Programmable thermostat, installed',
    nameEs: 'Termostato programable, instalado',
    category: 'thermostat',
    unit: 'each',
    unitPriceCents: 32_500,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 10,
  },
  {
    code: 'UV-LIGHT',
    name: 'UV germicidal light, installed',
    nameEs: 'Lámpara germicida UV, instalada',
    category: 'air_quality',
    unit: 'each',
    unitPriceCents: 49_500,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 10,
  },
];

export async function seedPriceBook(db: DbOrTx): Promise<void> {
  const rows = [...BUSINESS_ITEMS, ...STARTER_ITEMS].map((item) => ({
    code: item.code,
    name: item.name,
    nameEs: item.nameEs,
    description: item.description ?? null,
    descriptionEs: item.descriptionEs ?? null,
    category: item.category,
    unit: item.unit,
    unitPriceCents: item.unitPriceCents,
    unitCostCents: null,
    taxable: item.taxable,
    memberDiscountEligible: item.memberDiscountEligible,
    active: true,
    sortOrder: item.sortOrder,
  }));
  await db.insert(priceBookItems).values(rows).onConflictDoNothing({ target: priceBookItems.code });
}

// ---------------------------------------------------------------------------
// Housecall Pro import
// ---------------------------------------------------------------------------

export interface HousecallSeedOptions {
  /** Refresh every imported item from the files (price, cost, active, texts). Without it only missing items are added. */
  force?: boolean;
  /** Folder with services.csv, materials.csv and translations.json. Default: PRICEBOOK_DIR or src/db/seed-data/housecall. */
  dir?: string;
  log?: (line: string) => void;
}

export interface HousecallSeedResult {
  inserted: number;
  updated: number;
  skipped: number;
  /** True when the CSV exports are not on this machine: nothing was changed. */
  missingFiles: boolean;
  /** Starter placeholders deactivated because the real list replaces them. */
  retired: number;
  /** True when the fee settings were taken from the list (they were still at their defaults). */
  settingsApplied: boolean;
  /** Units not in the converter's known list (kept as written). */
  unknownUnits: string[];
  warnings: string[];
}

const here = path.dirname(fileURLToPath(import.meta.url));

/** Where the Housecall exports live: an explicit folder, PRICEBOOK_DIR, or src/db/seed-data/housecall (source or bundle). */
export function housecallDataDir(override?: string): string {
  if (override) return override;
  if (process.env.PRICEBOOK_DIR) return process.env.PRICEBOOK_DIR;
  const candidates = [
    path.resolve(here, '..', '..', 'db', 'seed-data', 'housecall'),
    path.resolve(here, '..', '..', 'src', 'db', 'seed-data', 'housecall'),
    path.resolve(process.cwd(), 'src', 'db', 'seed-data', 'housecall'),
    path.resolve(process.cwd(), 'apps', 'api', 'src', 'db', 'seed-data', 'housecall'),
  ];
  return candidates.find((dir) => existsSync(dir)) ?? candidates[0]!;
}

const translationsFileSchema = z.object({
  items: z.record(
    z.string(),
    z.object({ name: z.string().optional(), description: z.string().optional() }).passthrough(),
  ),
});

/** translations.json → { uuid: { name, description } }. A broken file is reported, not fatal. */
export function parseHousecallTranslations(json: string): { translations: HousecallTranslations; error: string | null } {
  try {
    const parsed = translationsFileSchema.safeParse(JSON.parse(json));
    if (!parsed.success) return { translations: {}, error: 'translations.json: unexpected shape (expected { items: { uuid: { name, description } } })' };
    const translations: HousecallTranslations = {};
    for (const [uuid, value] of Object.entries(parsed.data.items)) {
      translations[uuid] = { ...(value.name ? { name: value.name } : {}), ...(value.description ? { description: value.description } : {}) };
    }
    return { translations, error: null };
  } catch (err) {
    return { translations: {}, error: `translations.json: ${(err as Error).message}` };
  }
}

async function readHousecallFiles(dir: string) {
  const servicesPath = path.join(dir, 'services.csv');
  const materialsPath = path.join(dir, 'materials.csv');
  if (!existsSync(servicesPath) || !existsSync(materialsPath)) return null;
  const [servicesCsv, materialsCsv] = await Promise.all([readFile(servicesPath, 'utf8'), readFile(materialsPath, 'utf8')]);
  const translationsPath = path.join(dir, 'translations.json');
  const translated = existsSync(translationsPath)
    ? parseHousecallTranslations(await readFile(translationsPath, 'utf8'))
    : { translations: {}, error: `translations.json not found in ${dir}: items are imported without Spanish names` };
  return {
    services: parseHousecallServices(servicesCsv),
    materials: parseHousecallMaterials(materialsCsv),
    translations: translated.translations,
    translationsError: translated.error,
  };
}

type PriceBookInsert = typeof priceBookItems.$inferInsert;
type HousecallFields = Pick<
  PriceBookInsert,
  | 'name'
  | 'nameEs'
  | 'description'
  | 'descriptionEs'
  | 'internalNotes'
  | 'category'
  | 'subcategory'
  | 'unit'
  | 'unitPriceCents'
  | 'unitCostCents'
  | 'taxable'
  | 'memberDiscountEligible'
  | 'partNumber'
  | 'sortOrder'
  | 'active'
>;

/** Every field the files decide. The code is set only when a row is created. */
function housecallPatch(item: HousecallItem): HousecallFields {
  return {
    name: item.name,
    nameEs: item.nameEs,
    description: item.description,
    descriptionEs: item.descriptionEs,
    internalNotes: item.internalNotes,
    category: item.category,
    subcategory: item.subcategory,
    unit: item.unit,
    unitPriceCents: item.unitPriceCents,
    unitCostCents: item.unitCostCents,
    taxable: item.taxable,
    memberDiscountEligible: item.memberDiscountEligible,
    partNumber: item.partNumber,
    sortOrder: item.sortOrder,
    active: true,
  };
}

/**
 * Deactivates the STARTER_ITEMS placeholders (never the imported rows: they
 * have an external_ref) unless an estimate or invoice line points at them.
 */
export async function retireStarterPlaceholders(db: DbOrTx): Promise<number> {
  const codes = STARTER_ITEMS.map((item) => item.code);
  const rows = await db
    .update(priceBookItems)
    .set({ active: false })
    .where(
      and(
        inArray(priceBookItems.code, codes),
        isNull(priceBookItems.externalRef),
        eq(priceBookItems.active, true),
        notExists(
          db.select({ one: sql`1` }).from(estimateLines).where(eq(estimateLines.priceBookItemId, priceBookItems.id)),
        ),
        notExists(
          db.select({ one: sql`1` }).from(invoiceLines).where(eq(invoiceLines.priceBookItemId, priceBookItems.id)),
        ),
      ),
    )
    .returning({ id: priceBookItems.id });
  return rows.length;
}

/**
 * Saves the fees the price list implies while those settings are still at
 * their defaults. Once the owner (or an earlier run) changed any of them,
 * nothing is touched.
 */
export async function applyHousecallSettings(db: DbOrTx, derived: HousecallDerivedSettings): Promise<boolean> {
  const [row] = await db.select().from(businessSettings).where(eq(businessSettings.id, 1));
  const current: BusinessSettings = { ...DEFAULT_SETTINGS, ...(row?.values ?? {}) };
  const keys = Object.keys(derived) as (keyof HousecallDerivedSettings)[];
  const atDefaults = keys.every((key) => current[key] === DEFAULT_SETTINGS[key]);
  const alreadyApplied = keys.every((key) => current[key] === derived[key]);
  if (!atDefaults || alreadyApplied) return false;
  const values: BusinessSettings = { ...current, ...derived };
  if (row) {
    await db.update(businessSettings).set({ values, updatedAt: new Date() }).where(eq(businessSettings.id, 1));
  } else {
    await db.insert(businessSettings).values({ id: 1, values });
  }
  return true;
}

/**
 * Loads the Housecall Pro exports into the price book. Idempotent: rows are
 * matched by Housecall uuid; without `force` existing rows are left alone
 * (the owner's prices, costs and active flags win), with it they are refreshed.
 * Returns { inserted: 0, updated: 0, skipped: 0, missingFiles: true } when the
 * files are not on this machine (Render has none: the data is already in the
 * database).
 */
export async function seedPriceBookFromHousecall(
  db: DbOrTx,
  options: HousecallSeedOptions = {},
): Promise<HousecallSeedResult> {
  const log = options.log ?? ((line: string) => console.warn(line));
  const result: HousecallSeedResult = {
    inserted: 0,
    updated: 0,
    skipped: 0,
    missingFiles: false,
    retired: 0,
    settingsApplied: false,
    unknownUnits: [],
    warnings: [],
  };
  const dir = housecallDataDir(options.dir);
  const files = await readHousecallFiles(dir);
  if (!files) {
    result.missingFiles = true;
    log(
      `Price book: Housecall Pro exports not found in ${dir} (services.csv, materials.csv). Nothing imported. ` +
        'They are not in the repository (they hold costs): copy them there or point PRICEBOOK_DIR at them.',
    );
    return result;
  }
  const conversion = convertHousecall(files);
  result.unknownUnits = conversion.unknownUnits;
  result.warnings = [...(files.translationsError ? [files.translationsError] : []), ...conversion.warnings];

  await db.transaction(async (tx) => {
    const existing = await tx.select().from(priceBookItems);
    const byRef = new Map(existing.flatMap((row) => (row.externalRef ? [[row.externalRef, row] as const] : [])));
    const byCode = new Map(existing.map((row) => [row.code.toLowerCase(), row] as const));
    // Placeholders are retired on the first import (and on force), never on a routine re-run the owner may have undone.
    const firstImport = byRef.size === 0;

    for (const item of conversion.items) {
      const current = byRef.get(item.externalRef);
      if (current) {
        if (!options.force) {
          result.skipped += 1;
          continue;
        }
        await tx.update(priceBookItems).set(housecallPatch(item)).where(eq(priceBookItems.id, current.id));
        result.updated += 1;
        continue;
      }
      const placeholder = item.replacesCode ? byCode.get(item.replacesCode.toLowerCase()) : undefined;
      if (placeholder && !placeholder.externalRef) {
        await tx
          .update(priceBookItems)
          .set({ ...housecallPatch(item), externalRef: item.externalRef })
          .where(eq(priceBookItems.id, placeholder.id));
        byRef.set(item.externalRef, { ...placeholder, externalRef: item.externalRef });
        result.updated += 1;
        continue;
      }
      // An item the owner created by hand with the same code keeps it.
      let code = item.code;
      for (let n = 2; byCode.has(code.toLowerCase()); n += 1) code = `${item.code}-${n}`;
      if (code !== item.code) result.warnings.push(`${item.name}: code ${item.code} was taken, saved as ${code}`);
      const [row] = await tx
        .insert(priceBookItems)
        .values({ ...housecallPatch(item), code, externalRef: item.externalRef })
        .returning();
      byCode.set(code.toLowerCase(), row!);
      byRef.set(item.externalRef, row!);
      result.inserted += 1;
    }

    if (firstImport || options.force) result.retired = await retireStarterPlaceholders(tx);
    result.settingsApplied = await applyHousecallSettings(tx, housecallDerivedSettings(files.services));
  });

  log(
    `Price book (Housecall Pro): ${result.inserted} added, ${result.updated} refreshed, ${result.skipped} kept` +
      `${result.retired ? `, ${result.retired} placeholder(s) retired` : ''}` +
      `${result.settingsApplied ? ', fee settings applied' : ''}` +
      `${result.unknownUnits.length ? `, unknown units: ${result.unknownUnits.join(', ')}` : ''}`,
  );
  for (const warning of result.warnings) log(`  ! ${warning}`);
  return result;
}
