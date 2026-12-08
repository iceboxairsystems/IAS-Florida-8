/**
 * What the run's price book and fee settings actually are, read from the e2e
 * database, so the journeys quote real items and compute the money they expect
 * instead of hard-coding it.
 *
 * The seed loads the Housecall Pro list (420 items) when its CSV exports are on
 * the machine (apps/api/src/db/seed-data/housecall, not in the repository) and
 * retires the starter placeholders; without the files the starter items stay.
 * `picks()` names the equivalent item in either list.
 */
import { one, query } from './db';

export interface CatalogItem {
  id: string;
  code: string;
  name: string;
  category: string;
  subcategory: string | null;
  partNumber: string | null;
  unit: string;
  unitPriceCents: number;
  /** The company's cost (owner-only in the apps; read here only to check what the owner sees). */
  unitCostCents: number | null;
  taxable: boolean;
}

export interface FeeSettings {
  diagnosticFeeCents: number;
  diagnosticFeeTaxable: boolean;
  afterHoursFeeCents: number;
  afterHoursFeeTaxable: boolean;
  salesTaxRateBps: number;
  commercialDiagnosticFeeCents: number;
  commercialEmergencyDiagnosticFeeCents: number;
}

/** The business settings as the API uses them right now. */
export async function feeSettings(): Promise<FeeSettings> {
  const row = await one<{ values: Partial<FeeSettings> }>(`SELECT values FROM business_settings WHERE id = 1`);
  const v = row.values;
  return {
    diagnosticFeeCents: Number(v.diagnosticFeeCents),
    diagnosticFeeTaxable: Boolean(v.diagnosticFeeTaxable),
    afterHoursFeeCents: Number(v.afterHoursFeeCents),
    afterHoursFeeTaxable: Boolean(v.afterHoursFeeTaxable),
    salesTaxRateBps: Number(v.salesTaxRateBps),
    commercialDiagnosticFeeCents: Number(v.commercialDiagnosticFeeCents),
    commercialEmergencyDiagnosticFeeCents: Number(v.commercialEmergencyDiagnosticFeeCents),
  };
}

/** An active price book item by its exact English name. */
export async function itemNamed(name: string): Promise<CatalogItem> {
  const rows = await query<{
    id: string;
    code: string;
    name: string;
    category: string;
    subcategory: string | null;
    part_number: string | null;
    unit: string;
    unit_price_cents: number;
    unit_cost_cents: number | null;
    taxable: boolean;
  }>(
    `SELECT id, code, name, category, subcategory, part_number, unit, unit_price_cents, unit_cost_cents, taxable FROM price_book_items WHERE active AND name = $1`,
    [name],
  );
  if (rows.length !== 1) throw new Error(`Expected one active price book item named "${name}", found ${rows.length}`);
  const r = rows[0]!;
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    category: r.category,
    subcategory: r.subcategory,
    partNumber: r.part_number,
    unit: r.unit,
    unitPriceCents: r.unit_price_cents,
    unitCostCents: r.unit_cost_cents,
    taxable: r.taxable,
  };
}

/** True when the Housecall Pro list was imported into this run's database. */
export async function housecallImported(): Promise<boolean> {
  const rows = await query(`SELECT 1 FROM price_book_items WHERE code = 'S-0008' AND external_ref IS NOT NULL AND active`);
  return rows.length === 1;
}

export interface Picks {
  source: 'housecall' | 'starter';
  /** The repair the technician sells in the ideal day (a dual run capacitor). */
  capacitorService: CatalogItem;
  /** Its companion line: the part itself (Housecall) or an hour of labor (starter list). */
  capacitorExtra: CatalogItem;
  contactor: CatalogItem;
  blowerMotor: CatalogItem;
  thermostat: CatalogItem;
  filter: CatalogItem;
  uvLight: CatalogItem;
  /** A material with a part number, for the search by part number (Housecall only). */
  withPartNumber: CatalogItem | null;
}

const HOUSECALL = {
  capacitorService: 'Run Capacitor Replacement (Dual)',
  capacitorExtra: 'Dual Run Capacitor 45/5 MFD 440V',
  contactor: 'Contactor Replacement (Single Pole)',
  blowerMotor: 'Blower Motor Replacement (PSC)',
  thermostat: 'Programmable Thermostat Install',
  filter: 'Replace Air Filter',
  uvLight: 'Install UV Air Purification System',
} as const;

const STARTER = {
  capacitorService: 'Dual run capacitor replacement (up to 45/5 µF)',
  capacitorExtra: 'Labor (per hour)',
  contactor: 'Contactor replacement (single or double pole, 30 A)',
  blowerMotor: 'Blower motor replacement (PSC, up to 1/2 HP)',
  thermostat: 'Programmable thermostat, installed',
  filter: 'Air filter, 1 inch (standard size)',
  uvLight: 'UV germicidal light, installed',
} as const;

let cached: Promise<Picks> | null = null;

/** The items the journeys use, whichever list this run has. */
export function picks(): Promise<Picks> {
  cached ??= (async () => {
    const housecall = await housecallImported();
    const names = housecall ? HOUSECALL : STARTER;
    const [capacitorService, capacitorExtra, contactor, blowerMotor, thermostat, filter, uvLight] = await Promise.all([
      itemNamed(names.capacitorService),
      itemNamed(names.capacitorExtra),
      itemNamed(names.contactor),
      itemNamed(names.blowerMotor),
      itemNamed(names.thermostat),
      itemNamed(names.filter),
      itemNamed(names.uvLight),
    ]);
    return {
      source: housecall ? 'housecall' : 'starter',
      capacitorService,
      capacitorExtra,
      contactor,
      blowerMotor,
      thermostat,
      filter,
      uvLight,
      withPartNumber: housecall && capacitorExtra.partNumber ? capacitorExtra : null,
    };
  })();
  return cached;
}

/** Sales tax on the taxable parts, rounded to the cent like the pricing engine. */
export function taxOn(parts: readonly { cents: number; taxable: boolean }[], rateBps: number): number {
  const taxable = parts.filter((p) => p.taxable).reduce((sum, p) => sum + p.cents, 0);
  return Math.round((taxable * rateBps) / 10_000);
}

/** "$1,234.56" as the apps format it (en-US). */
export function money(cents: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
}

/** "1234.56": how a money input echoes its value. */
export function moneyInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Escapes a name for use inside a RegExp. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
