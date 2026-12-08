/**
 * seedPriceBookFromHousecall against a database, with small fixture files in a
 * temporary folder (the real exports hold costs and are not in the repository;
 * when they are present locally, one test also loads them).
 */
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { DEFAULT_SETTINGS } from '@ias/shared';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { businessSettings, estimateLines, estimateOptions, estimates, priceBookItems } from '../../db/schema';
import { getSettings } from '../../lib/settings';
import { HOUSECALL_SPECIAL } from './housecall';
import {
  BUSINESS_ITEMS,
  STARTER_ITEMS,
  housecallDataDir,
  parseHousecallTranslations,
  seedPriceBook,
  seedPriceBookFromHousecall,
} from './seed';

let t: TestContext;
beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

const SERVICES = [
  'industry,industry_uuid,category,uuid,name,description,price,cost,taxable,unit_of_measure,task_code,online_booking_enabled',
  'HVAC,ind_1,Blower Motors,olit_1,Replace Blower Motor ,"Restore airflow.",$909.50,$196.32,false,1,Replace Blower Motor_HVAC_SERVICE_0077,true',
  'HVAC,ind_1,Electrical,olit_2,Fan Relay Replacement,"Relay and test.",$176.55,$68.40,false,each,Fan relay replacement_HVAC_,true',
  `HVAC,ind_1,Diagnostic & Tune-Up,${HOUSECALL_SPECIAL.coldSnap},Cold Snap Premium Deep Wash,"Premium AC deep wash.",$500.00,$120.00,false,visit,Cold-Snap-Wash,true`,
  `HVAC,ind_1,Diagnostic & Tune-Up,${HOUSECALL_SPECIAL.diagnosticEstimateVisit},Diagnostic / Estimate Visit,"Complete inspection.",$105.93,$60.00,false,visit,Diagnostic_Estimate_,true`,
  `HVAC,ind_1,Repair Services,${HOUSECALL_SPECIAL.diagnosticCommercial},Diagnostic Service (Commercial),"Assess.",$450.00,$0.00,false,system,Diagnostic Service (Commercial)_HVAC_SERVICE_840,true`,
  `HVAC,ind_1,Repair Services,${HOUSECALL_SPECIAL.diagnosticCommercialEmergency},Diagnostic Service (Commercial Emergency) ,"Assess fast.",$600.00,$60.00,false,,,true`,
].join('\r\n');

const MATERIALS = [
  'category,subcategory_1,uuid,name,description,part_number,price,cost,taxable,unit_of_measure,material_markup_enabled',
  'Electrical Parts,Dual run capacitor,pbmat_1,Dual Run Capacitor 45/5 MFD 440V,"TITAN HD PRCFD455A.\nhttps://www.homedepot.com/p/1",PRCFD455A,$67.43,$26.97,false,each,true',
  'Filters,Pleated filters 1 in,pbmat_2,HDX 20x25x1 MERV 12 Pleated Filter (Pack 12),https://www.homedepot.com/p/2,,$245.00,$140.00,false,12,true',
].join('\n');

const TRANSLATIONS = JSON.stringify({
  reviewed: false,
  items: {
    olit_1: { name: 'Cambio de motor del soplador', description: 'Restablece el flujo de aire.' },
    pbmat_1: { name: 'Capacitor doble 45/5 MFD 440V' },
    [HOUSECALL_SPECIAL.coldSnap]: { name: 'Cold Snap: lavado profundo premium', description: 'Lavado profundo del equipo.' },
  },
});

function fixtureDir(overrides: Partial<Record<'services.csv' | 'materials.csv' | 'translations.json', string | null>> = {}): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'ias-housecall-'));
  const files = { 'services.csv': SERVICES, 'materials.csv': MATERIALS, 'translations.json': TRANSLATIONS, ...overrides };
  for (const [name, content] of Object.entries(files)) if (content != null) writeFileSync(path.join(dir, name), content);
  return dir;
}

const quiet = () => {};
const byCode = async (code: string) => (await t.db.select().from(priceBookItems).where(eq(priceBookItems.code, code)))[0];

describe('seedPriceBookFromHousecall', () => {
  it('imports the files once, maps the special items onto the business items and derives the fees', async () => {
    await seedPriceBook(t.db);
    const dir = fixtureDir();
    const result = await seedPriceBookFromHousecall(t.db, { dir, log: quiet });
    expect(result).toMatchObject({ inserted: 6, updated: 2, skipped: 0, missingFiles: false, settingsApplied: true });
    expect(result.retired).toBe(STARTER_ITEMS.length);

    const rows = await t.db.select().from(priceBookItems);
    expect(rows).toHaveLength(BUSINESS_ITEMS.length + STARTER_ITEMS.length + 6);
    expect(await byCode('S-0077')).toMatchObject({
      externalRef: 'olit_1',
      name: 'Replace Blower Motor',
      nameEs: 'Cambio de motor del soplador',
      descriptionEs: 'Restablece el flujo de aire.',
      category: 'repair',
      subcategory: 'Blower Motors',
      unitPriceCents: 90_950,
      unitCostCents: 19_632,
      taxable: false,
      active: true,
    });
    expect(await byCode('S-9001')).toMatchObject({ externalRef: 'olit_2' });
    expect(await byCode('M-0001')).toMatchObject({
      category: 'material',
      subcategory: 'Dual run capacitor',
      partNumber: 'PRCFD455A',
      description: 'TITAN HD PRCFD455A.',
      internalNotes: 'https://www.homedepot.com/p/1',
      nameEs: 'Capacitor doble 45/5 MFD 440V',
    });
    expect(await byCode('M-0002')).toMatchObject({ unit: 'pack of 12', description: null, internalNotes: 'https://www.homedepot.com/p/2' });

    // Cold Snap and the diagnostic visit refreshed the seed's rows instead of duplicating them.
    expect(rows.filter((r) => r.code.startsWith('COLD-SNAP'))).toHaveLength(1);
    expect(await byCode('COLD-SNAP')).toMatchObject({
      externalRef: HOUSECALL_SPECIAL.coldSnap,
      unitPriceCents: 50_000,
      unitCostCents: 12_000,
      category: 'maintenance',
      nameEs: 'Cold Snap: lavado profundo premium',
    });
    expect(await byCode('DIAG-RES')).toMatchObject({
      externalRef: HOUSECALL_SPECIAL.diagnosticEstimateVisit,
      unitPriceCents: 10_593,
      taxable: false,
      category: 'diagnostic',
      memberDiscountEligible: false,
    });
    expect(rows.filter((r) => r.category === 'commercial' && r.externalRef)).toHaveLength(2);

    // Starter placeholders are retired; the business items stay active.
    for (const item of STARTER_ITEMS) expect((await byCode(item.code))!.active).toBe(false);
    for (const item of BUSINESS_ITEMS) expect((await byCode(item.code))!.active).toBe(true);

    const settings = await getSettings(t.db);
    expect(settings).toMatchObject({
      diagnosticFeeCents: 10_593,
      diagnosticFeeTaxable: false,
      afterHoursFeeCents: 17_500,
      commercialDiagnosticFeeCents: 45_000,
      commercialEmergencyDiagnosticFeeCents: 60_000,
    });
    expect((await t.db.select().from(businessSettings))[0]!.updatedById).toBeNull();
  });

  it('is idempotent: a second run keeps the owner edits, force refreshes from the files', async () => {
    await seedPriceBook(t.db);
    const dir = fixtureDir();
    await seedPriceBookFromHousecall(t.db, { dir, log: quiet });
    await t.db
      .update(priceBookItems)
      .set({ unitPriceCents: 99_900, unitCostCents: 1, active: false, nameEs: 'Mi nombre' })
      .where(eq(priceBookItems.code, 'S-0077'));
    await t.db.update(priceBookItems).set({ active: true }).where(eq(priceBookItems.code, 'CAP-DUAL'));
    await t.db.delete(priceBookItems).where(eq(priceBookItems.code, 'M-0002'));

    const again = await seedPriceBookFromHousecall(t.db, { dir, log: quiet });
    expect(again).toMatchObject({ inserted: 1, updated: 0, skipped: 7, retired: 0, settingsApplied: false });
    expect(await byCode('S-0077')).toMatchObject({ unitPriceCents: 99_900, unitCostCents: 1, active: false, nameEs: 'Mi nombre' });
    expect((await byCode('CAP-DUAL'))!.active).toBe(true);
    expect(await byCode('M-0002')).toBeDefined();

    const forced = await seedPriceBookFromHousecall(t.db, { dir, force: true, log: quiet });
    expect(forced).toMatchObject({ inserted: 0, updated: 8, skipped: 0, retired: 1 });
    expect(await byCode('S-0077')).toMatchObject({
      unitPriceCents: 90_950,
      unitCostCents: 19_632,
      active: true,
      nameEs: 'Cambio de motor del soplador',
    });
    expect((await byCode('CAP-DUAL'))!.active).toBe(false);
    expect((await t.db.select().from(priceBookItems)).filter((r) => r.externalRef)).toHaveLength(8);
  });

  it('keeps a placeholder that an estimate line already uses, and never overwrites fee settings the owner changed', async () => {
    await seedPriceBook(t.db);
    const customer = await t.customer();
    const capacitor = (await byCode('CAP-DUAL'))!;
    const [estimate] = await t.db
      .insert(estimates)
      .values({ customerId: customer.id, propertyId: customer.propertyId, title: 'Capacitor' })
      .returning();
    const [option] = await t.db.insert(estimateOptions).values({ estimateId: estimate!.id, name: 'Repair' }).returning();
    await t.db.insert(estimateLines).values({
      optionId: option!.id,
      priceBookItemId: capacitor.id,
      kind: 'service',
      description: capacitor.name,
      quantity: 1,
      unitPriceCents: capacitor.unitPriceCents,
    });
    await t.db.insert(businessSettings).values({ id: 1, values: { ...DEFAULT_SETTINGS, diagnosticFeeCents: 12_900 } });

    const result = await seedPriceBookFromHousecall(t.db, { dir: fixtureDir(), log: quiet });
    expect(result.retired).toBe(STARTER_ITEMS.length - 1);
    expect((await byCode('CAP-DUAL'))!.active).toBe(true);
    expect(result.settingsApplied).toBe(false);
    expect((await getSettings(t.db)).diagnosticFeeCents).toBe(12_900);
  });

  it('creates the settings row when there is none and the business items when seedPriceBook did not run', async () => {
    const result = await seedPriceBookFromHousecall(t.db, { dir: fixtureDir(), log: quiet });
    expect(result).toMatchObject({ inserted: 8, updated: 0, settingsApplied: true });
    expect(await byCode('COLD-SNAP')).toMatchObject({ externalRef: HOUSECALL_SPECIAL.coldSnap, unitPriceCents: 50_000 });
    expect((await getSettings(t.db)).diagnosticFeeCents).toBe(10_593);
  });

  it('does nothing, with a note, when the exports are not on this machine', async () => {
    const notes: string[] = [];
    const empty = mkdtempSync(path.join(tmpdir(), 'ias-housecall-empty-'));
    const result = await seedPriceBookFromHousecall(t.db, { dir: empty, log: (line) => notes.push(line) });
    expect(result).toEqual({
      inserted: 0,
      updated: 0,
      skipped: 0,
      missingFiles: true,
      retired: 0,
      settingsApplied: false,
      unknownUnits: [],
      warnings: [],
    });
    expect(notes[0]).toMatch(/not found/);
    expect(notes[0]).toMatch(/PRICEBOOK_DIR/);
    expect(await t.db.select().from(priceBookItems)).toHaveLength(0);
    expect(await t.db.select().from(businessSettings)).toHaveLength(0);
  });

  it('warns about a missing or broken translations file and still imports', async () => {
    const result = await seedPriceBookFromHousecall(t.db, { dir: fixtureDir({ 'translations.json': null }), log: quiet });
    expect(result.inserted).toBe(8);
    expect(result.warnings[0]).toMatch(/translations.json not found/);
    expect((await byCode('S-0077'))!.nameEs).toBeNull();
    expect(parseHousecallTranslations('{').error).toMatch(/translations.json/);
    expect(parseHousecallTranslations('{"items": 3}').error).toMatch(/unexpected shape/);
    expect(parseHousecallTranslations('{"items": {"a": {"name": "x"}}}')).toEqual({ translations: { a: { name: 'x' } }, error: null });
  });

  it('reads PRICEBOOK_DIR when set', () => {
    const before = process.env.PRICEBOOK_DIR;
    process.env.PRICEBOOK_DIR = '/somewhere/housecall';
    try {
      expect(housecallDataDir()).toBe('/somewhere/housecall');
      expect(housecallDataDir('/explicit')).toBe('/explicit');
    } finally {
      if (before === undefined) delete process.env.PRICEBOOK_DIR;
      else process.env.PRICEBOOK_DIR = before;
    }
  });
});

// The real exports (not in the repository). Checks the whole list loads with unique codes and Spanish names.
const realDir = housecallDataDir();
describe.skipIf(!existsSync(path.join(realDir, 'services.csv')))('the real Housecall Pro exports', () => {
  it('load 420 items with unique codes, every one with a Spanish name', async () => {
    await seedPriceBook(t.db);
    const result = await seedPriceBookFromHousecall(t.db, { log: quiet });
    expect(result.missingFiles).toBe(false);
    expect(result.inserted + result.updated).toBe(420);
    expect(result.unknownUnits).toEqual([]);
    expect(result.warnings.filter((w) => !/code .* was taken/.test(w))).toEqual([]);
    const rows = await t.db.select().from(priceBookItems);
    const imported = rows.filter((r) => r.externalRef);
    expect(imported).toHaveLength(420);
    expect(new Set(rows.map((r) => r.code)).size).toBe(rows.length);
    expect(imported.every((r) => r.nameEs && r.nameEs.trim() !== '')).toBe(true);
    expect(imported.filter((r) => r.category !== 'material').every((r) => r.descriptionEs)).toBe(true);
    expect(imported.every((r) => !r.taxable)).toBe(true);
    expect(imported.every((r) => !/https?:\/\//.test(r.description ?? ''))).toBe(true);
    expect(imported.filter((r) => r.category === 'material')).toHaveLength(288);
    expect((await getSettings(t.db)).diagnosticFeeCents).toBe(10_593);
    const again = await seedPriceBookFromHousecall(t.db, { log: quiet });
    expect(again).toMatchObject({ inserted: 0, updated: 0, skipped: 420 });
  });
});
