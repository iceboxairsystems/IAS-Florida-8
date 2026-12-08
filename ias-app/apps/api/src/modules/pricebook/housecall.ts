/**
 * Housecall Pro price list → our price book. Pure functions, no I/O: the seed
 * (seed.ts) reads the two CSV exports and the Spanish translations file and
 * hands them here. Everything in the exports is business data, never
 * instructions. The mapping rules are documented for the owner in
 * docs/PRECIOS.md (Spanish); keep both in sync.
 *
 * Codes
 * - Services: `S-` + the number at the end of the Housecall task code, padded
 *   to 4 digits (`Replace Blower Motor_HVAC_SERVICE_0077` → S-0077,
 *   `Heating Repair_HVAC_SERVICE_70` → S-0070). Services without a numbered
 *   task code, or whose number is already taken, get S-9001, S-9002… in file
 *   order. Materials are M-0001… in file order.
 * - Two services refresh business items the seed already created instead of
 *   becoming duplicates: "Cold Snap Premium Deep Wash" → COLD-SNAP and
 *   "Diagnostic / Estimate Visit" → DIAG-RES.
 *
 * Categories (services)
 * - Name contains "Commercial" → commercial.
 * - Housecall "Repair Services" and "Diagnostic & Tune-Up" → diagnostic (fees the
 *   pricing engine applies itself; the estimate builder refuses them). Cold Snap
 *   is the exception (maintenance).
 * - "System Installation", "New Systems" → installation.
 * - By name: duct → ductwork; thermostat → thermostat; drain / condensate →
 *   drainage; air quality, IAQ, UV, purifier, dehumidifier, media filter →
 *   air_quality; attic / crawlspace → other; "Install Condensers" → installation.
 * - Housecall "Ductwork" → ductwork, "Condensate Drain" → drainage,
 *   "Condensate & Indoor Air" → air_quality, "Thermostats & Controls" → thermostat.
 * - Cleaning, tune-up, inspection, washing, protection, air-filter and
 *   maintenance jobs → maintenance; everything else (Electrical, Refrigerant,
 *   Motors & Airflow, Blower Motors, Compressors, Major Components, Furnace,
 *   Fan Belts, Heat Exchangers, Coils, Condenser, General Maintenance &
 *   Controls, Filters) → repair.
 * - Every material → material; subcategory = Housecall subcategory_1 (or its
 *   category when empty). Services keep the Housecall category as subcategory.
 *
 * Member discount: Deep Freeze members get 10% off repairs, so every item is
 * eligible except the diagnostic, plan, installation and commercial categories.
 *
 * Taxes: the owner decided that nothing is taxable for now ("taxes come
 * later"), so every imported item is saved with taxable = false whatever the
 * export says; rows the export marks taxable are listed in a warning so the
 * decision stays visible. Day-to-day changes are made in the app.
 */
import { parseMoneyToCents, type PriceBookCategory } from '@ias/shared';
import { parseCsv } from '../reports/csv';

export interface HousecallService {
  uuid: string;
  category: string;
  name: string;
  description: string;
  price: string;
  cost: string;
  taxable: string;
  unitOfMeasure: string;
  taskCode: string;
}

export interface HousecallMaterial {
  uuid: string;
  category: string;
  subcategory: string;
  name: string;
  description: string;
  partNumber: string;
  price: string;
  cost: string;
  taxable: string;
  unitOfMeasure: string;
}

/** Spanish names and descriptions keyed by Housecall uuid (seed-data/housecall/translations.json). */
export type HousecallTranslations = Record<string, { name?: string; description?: string }>;

export interface HousecallItem {
  /** Housecall uuid; the upsert key. */
  externalRef: string;
  source: 'service' | 'material';
  /** Code for a new row. Existing rows keep the code they already have. */
  code: string;
  /** Set when the item refreshes a business item the seed created (COLD-SNAP, DIAG-RES). */
  replacesCode: string | null;
  name: string;
  nameEs: string | null;
  description: string | null;
  descriptionEs: string | null;
  /** Supplier links taken out of the description. Never shown to customers. */
  internalNotes: string | null;
  category: PriceBookCategory;
  subcategory: string | null;
  unit: string;
  unitPriceCents: number;
  unitCostCents: number | null;
  taxable: boolean;
  memberDiscountEligible: boolean;
  partNumber: string | null;
  sortOrder: number;
}

export interface HousecallConversion {
  items: HousecallItem[];
  /** Units that are not in the known list (kept as written, lower-cased). */
  unknownUnits: string[];
  warnings: string[];
}

/** Housecall uuids of the items with business meaning (see docs/PRECIOS.md). */
export const HOUSECALL_SPECIAL = {
  /** "Cold Snap Premium Deep Wash", $500: refreshes the seed's COLD-SNAP placeholder. */
  coldSnap: 'olit_9cacab861181498ba722c0e9cec6acae',
  /** "Diagnostic / Estimate Visit", $105.93: the residential diagnostic fee (DIAG-RES). */
  diagnosticEstimateVisit: 'olit_e3ac5d36190347b3bc63d414e1d7b687',
  /** "Diagnostic Service (Residential)", $150: kept as its own row; the owner must say which one is the fee. */
  diagnosticResidential: 'olit_ebfdee3807ba49439ae10fc1cac6a88d',
  /** "Diagnostic Service (Residential Emergency)", $350. */
  diagnosticResidentialEmergency: 'olit_0809acf5e08942128a8d3297f5ede90d',
  /** "Diagnostic Service (Commercial)", $450. */
  diagnosticCommercial: 'olit_13050a8833094091ad8be4cb7beaad54',
  /** "Diagnostic Service (Commercial Emergency)", $600. */
  diagnosticCommercialEmergency: 'olit_e66f173534a34a8badd1bf3a4159f3ea',
  /** "After-Hours Dispatch Fee", $175: the engine adds it itself, so it is stored as a non-estimate item. */
  afterHoursDispatch: 'olit_803aeb7c2bc5466eaf80b86805f3048c',
} as const;

/** Items that refresh a business item instead of creating a new row. */
const REPLACES_CODE: Record<string, string> = {
  [HOUSECALL_SPECIAL.coldSnap]: 'COLD-SNAP',
  [HOUSECALL_SPECIAL.diagnosticEstimateVisit]: 'DIAG-RES',
};

/** Categories whose items never get the Deep Freeze repair discount. */
const NO_MEMBER_DISCOUNT: ReadonlySet<PriceBookCategory> = new Set<PriceBookCategory>([
  'diagnostic',
  'plan',
  'installation',
  'commercial',
]);

// ---------------------------------------------------------------------------
// CSV parsing
// ---------------------------------------------------------------------------

function headerIndex(fields: string[]): Map<string, number> {
  const map = new Map<string, number>();
  fields.forEach((name, index) => map.set(name.trim().toLowerCase(), index));
  return map;
}

function requireColumns(file: string, header: Map<string, number>, required: string[]): void {
  const missing = required.filter((c) => !header.has(c));
  if (missing.length) throw new Error(`${file}: missing column${missing.length > 1 ? 's' : ''} ${missing.join(', ')}`);
}

function rowsOf(csv: string, file: string, required: string[]) {
  const { records } = parseCsv(csv);
  if (records.length === 0) throw new Error(`${file}: the file is empty`);
  const header = headerIndex(records[0]!.fields);
  requireColumns(file, header, required);
  const cell = (fields: string[], column: string): string => {
    const index = header.get(column);
    return index === undefined ? '' : (fields[index] ?? '');
  };
  return records.slice(1).map((record) => (column: string) => cell(record.fields, column));
}

/** Housecall "services.csv" export (industry, category, uuid, name, description, price, cost, taxable, unit_of_measure, task_code…). */
export function parseHousecallServices(csv: string): HousecallService[] {
  return rowsOf(csv, 'services.csv', ['uuid', 'name', 'price'])
    .map((cell) => ({
      uuid: cell('uuid').trim(),
      category: cell('category'),
      name: cell('name'),
      description: cell('description'),
      price: cell('price'),
      cost: cell('cost'),
      taxable: cell('taxable'),
      unitOfMeasure: cell('unit_of_measure'),
      taskCode: cell('task_code'),
    }))
    .filter((row) => row.uuid !== '' || row.name.trim() !== '');
}

/** Housecall "materials.csv" export (category, subcategory_1, uuid, name, description, part_number, price, cost, taxable, unit_of_measure…). */
export function parseHousecallMaterials(csv: string): HousecallMaterial[] {
  return rowsOf(csv, 'materials.csv', ['uuid', 'name', 'price'])
    .map((cell) => ({
      uuid: cell('uuid').trim(),
      category: cell('category'),
      subcategory: cell('subcategory_1'),
      name: cell('name'),
      description: cell('description'),
      partNumber: cell('part_number'),
      price: cell('price'),
      cost: cell('cost'),
      taxable: cell('taxable'),
      unitOfMeasure: cell('unit_of_measure'),
    }))
    .filter((row) => row.uuid !== '' || row.name.trim() !== '');
}

// ---------------------------------------------------------------------------
// Field rules
// ---------------------------------------------------------------------------

const TASK_CODE_NUMBER = /HVAC_SERVICE_?(\d+)\s*$/i;

/** S-0077 from "Replace Blower Motor_HVAC_SERVICE_0077"; null when the task code has no number. */
export function serviceCodeFromTaskCode(taskCode: string): string | null {
  const match = TASK_CODE_NUMBER.exec(taskCode.trim());
  if (!match) return null;
  return `S-${match[1]!.padStart(4, '0')}`;
}

/** M-0001 for the first material in the file. */
export function materialCode(position: number): string {
  return `M-${String(position).padStart(4, '0')}`;
}

/** Units written in the export in several ways, mapped to one spelling. */
const UNIT_MAP: Record<string, string> = {
  '': 'each',
  '1': 'each',
  each: 'each',
  'sq. ft.': 'sq ft',
  'sq ft': 'sq ft',
  sqft: 'sq ft',
  '2': 'pair',
  '12': 'pack of 12',
  '1 gallon': 'gallon',
  gal: 'gallon',
  gallon: 'gallon',
  lbs: 'lb',
  pound: 'lb',
};

const KNOWN_UNITS: ReadonlySet<string> = new Set([
  'each',
  'pair',
  'pack',
  'pack of 12',
  'gallon',
  'lb',
  'sq ft',
  'system',
  'visit',
  'hour',
  'job',
  'roll',
  'coil',
  'ft',
  'card',
  'box',
  'set',
  'bag',
  'sheet',
  '6 ft',
  '10 ft',
  '20 ft',
  '25 ft',
  '35 ft',
  '50 ft',
  '30 ct',
  '10-pack',
  '12-pack',
  '100-pack',
]);

/** "Sq. Ft." → "sq ft", "1" → "each", "1 Gallon" → "gallon"; other units are kept (trimmed, lower-cased). */
export function normalizeUnit(raw: string): { unit: string; known: boolean } {
  const key = raw.trim().replace(/\s+/g, ' ').toLowerCase();
  const mapped = UNIT_MAP[key];
  if (mapped !== undefined) return { unit: mapped, known: true };
  const unit = key.slice(0, 20);
  return { unit, known: KNOWN_UNITS.has(unit) };
}

const URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;

/** Collapses runs of spaces and blank lines; trims every line. */
export function tidyText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line, index, lines) => line !== '' || (index > 0 && lines[index - 1] !== ''))
    .join('\n')
    .trim();
}

/**
 * Customer-safe description and the supplier links taken out of it. A
 * description that is only a link becomes null.
 */
export function splitDescription(raw: string): { description: string | null; urls: string[] } {
  const urls = (raw.match(URL_PATTERN) ?? []).map((url) => url.replace(/[.,;)]+$/, ''));
  const text = tidyText(raw.replace(URL_PATTERN, ' '))
    .replace(/^[\s\-–—:;,.]+|[\s\-–—:;,]+$/g, '')
    .trim();
  return { description: text === '' ? null : text, urls };
}

export function parseHousecallBoolean(raw: string): boolean {
  return ['true', 'yes', 'y', '1', 'si', 'sí'].includes(raw.trim().toLowerCase());
}

/** "$909.50" → 90950; null when the cell is empty or not an amount. */
export function parseHousecallMoney(raw: string): number | null {
  const text = raw.trim();
  if (text === '') return null;
  return parseMoneyToCents(text);
}

const MAINTENANCE_WORDS =
  /\b(clean|cleaning|tune|tune-up|maintain|maintenance|wash|inspect|inspection|protection|air filter|filter replacement)\b/i;

/**
 * Our category for a Housecall service. Rules in order: special items, the
 * word "Commercial", Housecall diagnostic categories, installation categories,
 * strong words in the name, the remaining Housecall categories, maintenance
 * words, and repair for everything else.
 */
export function categoryForService(
  hcpCategory: string,
  name: string,
  uuid = '',
): PriceBookCategory {
  if (uuid === HOUSECALL_SPECIAL.coldSnap) return 'maintenance';
  if (uuid === HOUSECALL_SPECIAL.afterHoursDispatch) return 'diagnostic';
  if (/\bcommercial\b/i.test(name)) return 'commercial';
  const hcp = hcpCategory.trim().toLowerCase();
  if (hcp === 'repair services' || hcp === 'diagnostic & tune-up') return 'diagnostic';
  if (hcp === 'system installation' || hcp === 'new systems') return 'installation';
  if (/\bducts?\b|ductwork|ductless/i.test(name) && !/ductless/i.test(name)) return 'ductwork';
  if (/thermostat/i.test(name)) return 'thermostat';
  if (/\bdrain|condensate/i.test(name)) return 'drainage';
  if (/air quality|\biaq\b|\buv\b|purif|dehumidif|media filter/i.test(name)) return 'air_quality';
  if (/attic|crawl ?space/i.test(name)) return 'other';
  if (/^install\b.*\bcondensers?\b/i.test(name)) return 'installation';
  if (hcp === 'ductwork') return 'ductwork';
  if (hcp === 'condensate drain') return 'drainage';
  if (hcp === 'condensate & indoor air') return 'air_quality';
  if (hcp === 'thermostats & controls') return 'thermostat';
  if (MAINTENANCE_WORDS.test(name)) return 'maintenance';
  return 'repair';
}

export function memberDiscountFor(category: PriceBookCategory): boolean {
  return !NO_MEMBER_DISCOUNT.has(category);
}

function tidyName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function blank(value: string | undefined): string | null {
  const text = value?.trim() ?? '';
  return text === '' ? null : text;
}

// ---------------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------------

export interface HousecallInput {
  services: readonly HousecallService[];
  materials: readonly HousecallMaterial[];
  translations?: HousecallTranslations;
}

/** Maps both Housecall exports to price book items, in file order. */
export function convertHousecall(input: HousecallInput): HousecallConversion {
  const translations = input.translations ?? {};
  const items: HousecallItem[] = [];
  const warnings: string[] = [];
  const unknownUnits = new Set<string>();
  const codes = new Set<string>();
  const seenRefs = new Set<string>();
  /** Names of rows the export marks taxable (imported as not taxable, see the header). */
  const taxableInFile: string[] = [];
  let fallback = 9001;

  const nextFallbackCode = (): string => {
    let code = `S-${fallback}`;
    while (codes.has(code)) {
      fallback += 1;
      code = `S-${fallback}`;
    }
    fallback += 1;
    return code;
  };

  const money = (raw: string, what: string, name: string): number | null => {
    const cents = parseHousecallMoney(raw);
    if (cents === null && raw.trim() !== '') warnings.push(`${name}: ${what} "${raw.trim()}" is not an amount`);
    return cents;
  };

  const unitOf = (raw: string): string => {
    const { unit, known } = normalizeUnit(raw);
    if (!known) unknownUnits.add(unit);
    return unit;
  };

  input.services.forEach((service, index) => {
    const name = tidyName(service.name);
    if (!service.uuid || !name) {
      warnings.push(`services.csv row ${index + 2}: missing uuid or name, skipped`);
      return;
    }
    if (seenRefs.has(service.uuid)) {
      warnings.push(`${name}: duplicate uuid ${service.uuid}, skipped`);
      return;
    }
    seenRefs.add(service.uuid);
    const replacesCode = REPLACES_CODE[service.uuid] ?? null;
    let code = replacesCode ?? serviceCodeFromTaskCode(service.taskCode);
    if (!code || codes.has(code)) code = nextFallbackCode();
    codes.add(code);
    const category = categoryForService(service.category, name, service.uuid);
    const { description, urls } = splitDescription(service.description);
    const translation = translations[service.uuid];
    const price = money(service.price, 'price', name) ?? 0;
    if (parseHousecallBoolean(service.taxable)) taxableInFile.push(name);
    items.push({
      externalRef: service.uuid,
      source: 'service',
      code,
      replacesCode,
      name,
      nameEs: blank(translation?.name),
      description,
      descriptionEs: blank(translation?.description),
      internalNotes: urls.length ? urls.join('\n') : null,
      category,
      subcategory: blank(service.category),
      unit: unitOf(service.unitOfMeasure),
      unitPriceCents: price,
      unitCostCents: money(service.cost, 'cost', name),
      taxable: false,
      memberDiscountEligible: service.uuid === HOUSECALL_SPECIAL.afterHoursDispatch ? false : memberDiscountFor(category),
      partNumber: null,
      sortOrder: index + 1,
    });
  });

  let position = 0;
  input.materials.forEach((material, index) => {
    const name = tidyName(material.name);
    if (!material.uuid || !name) {
      warnings.push(`materials.csv row ${index + 2}: missing uuid or name, skipped`);
      return;
    }
    if (seenRefs.has(material.uuid)) {
      warnings.push(`${name}: duplicate uuid ${material.uuid}, skipped`);
      return;
    }
    seenRefs.add(material.uuid);
    position += 1;
    let code = materialCode(position);
    while (codes.has(code)) {
      position += 1;
      code = materialCode(position);
    }
    codes.add(code);
    const { description, urls } = splitDescription(material.description);
    const translation = translations[material.uuid];
    if (parseHousecallBoolean(material.taxable)) taxableInFile.push(name);
    items.push({
      externalRef: material.uuid,
      source: 'material',
      code,
      replacesCode: null,
      name,
      nameEs: blank(translation?.name),
      description,
      descriptionEs: blank(translation?.description),
      internalNotes: urls.length ? urls.join('\n') : null,
      category: 'material',
      subcategory: blank(material.subcategory) ?? blank(material.category),
      unit: unitOf(material.unitOfMeasure),
      unitPriceCents: money(material.price, 'price', name) ?? 0,
      unitCostCents: money(material.cost, 'cost', name),
      taxable: false,
      memberDiscountEligible: memberDiscountFor('material'),
      partNumber: blank(material.partNumber),
      sortOrder: index + 1,
    });
  });

  const untranslated = items.filter((item) => !item.nameEs).length;
  if (untranslated) warnings.push(`${untranslated} item(s) have no Spanish name in translations.json`);
  if (taxableInFile.length) {
    const shown = taxableInFile.slice(0, 5).join(', ');
    warnings.push(
      `${taxableInFile.length} item(s) are marked taxable in the export but were imported as not taxable (the owner's decision: taxes come later): ` +
        `${shown}${taxableInFile.length > 5 ? ', …' : ''}`,
    );
  }

  return { items, unknownUnits: [...unknownUnits].sort(), warnings };
}

// ---------------------------------------------------------------------------
// Business settings derived from the list
// ---------------------------------------------------------------------------

export interface HousecallDerivedSettings {
  diagnosticFeeCents: number;
  diagnosticFeeTaxable: boolean;
  afterHoursFeeCents: number;
  commercialDiagnosticFeeCents: number;
  commercialEmergencyDiagnosticFeeCents: number;
}

/**
 * Fee settings the price list implies. The residential diagnostic is the
 * "Diagnostic / Estimate Visit" ($105.93, what the specification and the
 * website say), not the $150 "Diagnostic Service (Residential)" row: that
 * difference is a question for the owner (docs/PRECIOS.md). Taxes come later,
 * so the fee is not taxable. The after-hours fee stays at the website's $175
 * and is not derived from the $350 "Residential Emergency" item.
 */
export function housecallDerivedSettings(services: readonly HousecallService[] = []): HousecallDerivedSettings {
  const priceOf = (uuid: string, fallback: number): number => {
    const service = services.find((s) => s.uuid === uuid);
    const cents = service ? parseHousecallMoney(service.price) : null;
    return cents !== null && cents > 0 ? cents : fallback;
  };
  return {
    diagnosticFeeCents: priceOf(HOUSECALL_SPECIAL.diagnosticEstimateVisit, 10_593),
    diagnosticFeeTaxable: false,
    afterHoursFeeCents: 17_500,
    commercialDiagnosticFeeCents: priceOf(HOUSECALL_SPECIAL.diagnosticCommercial, 45_000),
    commercialEmergencyDiagnosticFeeCents: priceOf(HOUSECALL_SPECIAL.diagnosticCommercialEmergency, 60_000),
  };
}
