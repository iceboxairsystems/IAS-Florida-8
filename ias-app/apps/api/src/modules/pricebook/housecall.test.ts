/**
 * Pure conversion rules for the Housecall Pro exports. Uses small inline
 * fixtures only: the real exports hold the company's costs and are not in the
 * repository.
 */
import { describe, expect, it } from 'vitest';
import {
  HOUSECALL_SPECIAL,
  categoryForService,
  convertHousecall,
  housecallDerivedSettings,
  materialCode,
  normalizeUnit,
  parseHousecallMaterials,
  parseHousecallServices,
  serviceCodeFromTaskCode,
  splitDescription,
  tidyText,
} from './housecall';

const SERVICES_HEADER =
  'industry,industry_uuid,category,uuid,name,description,price,cost,taxable,unit_of_measure,task_code,online_booking_enabled';

function servicesCsv(rows: string[]): string {
  return [SERVICES_HEADER, ...rows].join('\r\n');
}

const svc = (
  category: string,
  uuid: string,
  name: string,
  description: string,
  price: string,
  cost: string,
  unit: string,
  taskCode: string,
) =>
  `Heating & Air Conditioning,ind_1,${category},${uuid},${name},"${description.replace(/"/g, '""')}",${price},${cost},false,${unit},${taskCode},true`;

const SERVICES = servicesCsv([
  svc('Blower Motors', 'olit_1', 'Replace Blower Motor ', 'Restore airflow.\r\n\r\nNew motor installed.', '$909.50', '$196.32', '1', 'Replace Blower Motor_HVAC_SERVICE_0077'),
  svc('Furnace', 'olit_2', 'Heating Repair', 'Price variable per parts.', '$128.40', '$120.00', '1', 'Heating Repair_HVAC_SERVICE_70'),
  svc('Blower Motors', 'olit_3', 'Install HVAC Evaporator Motor', 'Install evaporator motor.', '$909.50', '$275.97', '', 'Replace Or Install Hvac Evaporator Motor_HVAC_SERVICE_4'),
  svc('Thermostats & Controls', 'olit_4', 'Zone Control Repair', 'Zone board diagnostics.', '$315.65', '$60.00', 'each', 'Zone control repair_HVAC_SERVICE_004'),
  svc('Electrical', 'olit_5', 'Fan Relay Replacement', 'Relay and test.', '$176.55', '$68.40', 'each', 'Fan relay replacement_HVAC_'),
  svc('Repair Services', 'olit_6', 'Diagnostic Service (Commercial) ', 'Assess the system.', '$450.00', '$0.00', 'system', 'Diagnostic Service (Commercial)_HVAC_SERVICE_840'),
  svc('Diagnostic & Tune-Up', HOUSECALL_SPECIAL.coldSnap, 'Cold Snap Premium Deep Wash', 'Premium AC deep wash.', '$500.00', '$120.00', 'visit', 'Cold-Snap-Wash'),
  svc('Diagnostic & Tune-Up', HOUSECALL_SPECIAL.diagnosticEstimateVisit, 'Diagnostic / Estimate Visit', 'Complete inspection.', '$105.93', '$60.00', 'visit', 'Diagnostic_Estimate_'),
  svc('Diagnostic & Tune-Up', HOUSECALL_SPECIAL.afterHoursDispatch, 'After-Hours Dispatch Fee', 'Outside regular hours.', '$175.00', '$90.00', 'visit', 'After-Hours_Dispatch'),
  svc('Repair Services', HOUSECALL_SPECIAL.diagnosticCommercial, 'Diagnostic Service (Commercial)', 'Assess.', '$450.00', '$0.00', 'system', 'Diagnostic Service (Commercial)_HVAC_SERVICE_841'),
  svc('Filters', 'olit_7', 'Seal and Insulate Ducts', 'Priced after inspection.', '$0.00', '$60.00', 'Sq. Ft.', 'Seal and Insulate Ducts_HVAC_SERVICE_470'),
  svc('System Installation', 'olit_8', 'Install 2-Ton HVAC System', 'Install and configure.', '$9500.00', '$120.00', 'system', 'Install 2-Ton Hvac System_HVAC_SERVICE_950'),
  svc('Coils', 'olit_9', 'Clean Coils', 'Coil cleaning.', '$620.60', '', '2', 'Clean Coils_HVAC_SERVICE_110'),
]);

const MATERIALS_HEADER =
  'category,subcategory_1,uuid,name,description,part_number,price,cost,taxable,unit_of_measure,material_markup_enabled';

const mat = (
  category: string,
  subcategory: string,
  uuid: string,
  name: string,
  description: string,
  partNumber: string,
  price: string,
  cost: string,
  unit: string,
) =>
  `${category},${subcategory},${uuid},${name},"${description.replace(/"/g, '""')}",${partNumber},${price},${cost},false,${unit},true`;

const MATERIALS = [
  MATERIALS_HEADER,
  mat('Filters', 'Pleated filters 1 in', 'pbmat_1', 'HDX 20x25x1 MERV 12 Pleated Filter (Pack 12)', 'https://www.homedepot.com/p/HDX-318542672', '', '$245.00', '$140.00', '12'),
  mat('Electrical Parts', 'Dual run capacitor', 'pbmat_2', 'Dual Run Capacitor 45/5 MFD 440V', 'TITAN HD PRCFD455A round dual run capacitor.\r\nhttps://www.homedepot.com/p/TITAN-336140760', 'PRCFD455A', '$67.43', '$26.97', 'each'),
  mat('Chemicals', '', 'pbmat_3', '1 Gal. Foaming Coil and Condenser Cleaner', 'https://www.homedepot.com/p/x', '', '$67.45', '$26.98', '1 Gallon'),
  mat('Refrigerant', '', 'pbmat_4', 'Refrigerant - R-410A', 'Quote on estimate.', '', '$0.00', '', 'lb'),
  mat('Shop Supplies', '', 'pbmat_5', 'Odd thing', '', '', '$1.00', '$0.50', 'Crate '),
].join('\n');

const TRANSLATIONS = {
  olit_1: { name: 'Cambio de motor del soplador', description: 'Restablece el flujo de aire.' },
  pbmat_2: { name: 'Capacitor doble 45/5 MFD 440V' },
};

describe('Housecall parsing', () => {
  it('reads both exports by column name and trims uuids', () => {
    const services = parseHousecallServices(SERVICES);
    expect(services).toHaveLength(13);
    expect(services[0]).toMatchObject({
      uuid: 'olit_1',
      category: 'Blower Motors',
      name: 'Replace Blower Motor ',
      price: '$909.50',
      cost: '$196.32',
      taxable: 'false',
      unitOfMeasure: '1',
      taskCode: 'Replace Blower Motor_HVAC_SERVICE_0077',
    });
    const materials = parseHousecallMaterials(MATERIALS);
    expect(materials).toHaveLength(5);
    expect(materials[1]).toMatchObject({ subcategory: 'Dual run capacitor', partNumber: 'PRCFD455A' });
  });

  it('rejects files without the columns it needs', () => {
    expect(() => parseHousecallServices('a,b\n1,2')).toThrow(/missing columns uuid, name, price/);
    expect(() => parseHousecallMaterials('')).toThrow(/empty/);
  });
});

describe('Housecall field rules', () => {
  it('derives service codes from the task code number, padded to four digits', () => {
    expect(serviceCodeFromTaskCode('Replace Blower Motor_HVAC_SERVICE_0077')).toBe('S-0077');
    expect(serviceCodeFromTaskCode('Heating Repair_HVAC_SERVICE_70')).toBe('S-0070');
    expect(serviceCodeFromTaskCode('Repair CompressorHVAC_SERVICE_190')).toBe('S-0190');
    expect(serviceCodeFromTaskCode('Install Multi-Zone_HVAC_SERVICE_1000')).toBe('S-1000');
    expect(serviceCodeFromTaskCode('Fan relay replacement_HVAC_')).toBeNull();
    expect(serviceCodeFromTaskCode('')).toBeNull();
    expect(materialCode(7)).toBe('M-0007');
  });

  it('normalizes units and flags unknown ones', () => {
    expect(normalizeUnit('1')).toEqual({ unit: 'each', known: true });
    expect(normalizeUnit('')).toEqual({ unit: 'each', known: true });
    expect(normalizeUnit('Sq. Ft.')).toEqual({ unit: 'sq ft', known: true });
    expect(normalizeUnit('1 Gallon')).toEqual({ unit: 'gallon', known: true });
    expect(normalizeUnit('12')).toEqual({ unit: 'pack of 12', known: true });
    expect(normalizeUnit('2')).toEqual({ unit: 'pair', known: true });
    expect(normalizeUnit('50 ft ')).toEqual({ unit: '50 ft', known: true });
    expect(normalizeUnit('Crate ')).toEqual({ unit: 'crate', known: false });
  });

  it('takes links out of descriptions and tidies whitespace', () => {
    expect(splitDescription('https://www.homedepot.com/p/x')).toEqual({ description: null, urls: ['https://www.homedepot.com/p/x'] });
    expect(splitDescription('Packard C230A https://www.homedepot.com/p/Packard-1.')).toEqual({
      description: 'Packard C230A',
      urls: ['https://www.homedepot.com/p/Packard-1'],
    });
    expect(splitDescription('https://a.example/1\r\nDiversitech 4JR0540')).toEqual({
      description: 'Diversitech 4JR0540',
      urls: ['https://a.example/1'],
    });
    expect(tidyText('Issues?\r\n\r\n\r\nDust  \n Allergens\n\n')).toBe('Issues?\n\nDust\nAllergens');
    expect(splitDescription('   ')).toEqual({ description: null, urls: [] });
  });

  it('maps Housecall categories and names to ours', () => {
    expect(categoryForService('Repair Services', 'Diagnostic Service (Residential)')).toBe('diagnostic');
    expect(categoryForService('Repair Services', 'Diagnostic Service (Commercial)')).toBe('commercial');
    expect(categoryForService('Diagnostic & Tune-Up', 'Diagnostic / Estimate Visit')).toBe('diagnostic');
    expect(categoryForService('Diagnostic & Tune-Up', 'Cold Snap Premium Deep Wash', HOUSECALL_SPECIAL.coldSnap)).toBe('maintenance');
    expect(categoryForService('Diagnostic & Tune-Up', 'After-Hours Dispatch Fee', HOUSECALL_SPECIAL.afterHoursDispatch)).toBe('diagnostic');
    expect(categoryForService('System Installation', 'Install HVAC Ductwork')).toBe('installation');
    expect(categoryForService('New Systems', 'Arctic: High-Efficiency System')).toBe('installation');
    expect(categoryForService('Filters', 'Clean Air Ducts')).toBe('ductwork');
    expect(categoryForService('Furnace', 'Duct Cleaning')).toBe('ductwork');
    expect(categoryForService('Ductwork', 'Return Filter Rack / Grille Replacement')).toBe('ductwork');
    expect(categoryForService('Furnace', 'Thermostat')).toBe('thermostat');
    expect(categoryForService('General Maintenance & Controls', 'Thermostat Wiring Service')).toBe('thermostat');
    expect(categoryForService('Condensate Drain', 'Replace Condensate Pump')).toBe('drainage');
    expect(categoryForService('Condensate & Indoor Air', 'Flurry: Drain Flush & Protect')).toBe('drainage');
    expect(categoryForService('Condensate & Indoor Air', 'Pure Air UV')).toBe('air_quality');
    expect(categoryForService('Filters', 'Perform IAQ Testing')).toBe('air_quality');
    expect(categoryForService('Furnace', 'Air Quality Improvement')).toBe('air_quality');
    expect(categoryForService('Condensate & Indoor Air', 'Media Filter Cabinet Install')).toBe('air_quality');
    expect(categoryForService('General Maintenance & Controls', 'Seal Attic and Crawlspace')).toBe('other');
    expect(categoryForService('Condenser', 'Install Condensers')).toBe('installation');
    expect(categoryForService('Condenser', 'Level and Adjust Condenser with Risers')).toBe('repair');
    expect(categoryForService('Compressors', 'Install Hard Start Kit')).toBe('repair');
    expect(categoryForService('Coils', 'Clean Coils')).toBe('maintenance');
    expect(categoryForService('Coils', 'Inspect Coils')).toBe('maintenance');
    expect(categoryForService('Coils', 'Replace Coils')).toBe('repair');
    expect(categoryForService('Filters', 'Replace Air Filter')).toBe('maintenance');
    expect(categoryForService('Electrical', 'Storm Shield: Hurricane-Season Protection')).toBe('maintenance');
    expect(categoryForService('Electrical', 'AC Surge Protector Install')).toBe('repair');
    expect(categoryForService('General Maintenance & Controls', 'Capacitor Replacement')).toBe('repair');
    expect(categoryForService('Refrigerant', 'Filter Drier Replacement')).toBe('repair');
    expect(categoryForService('Motors & Airflow', 'Blower Motor Replacement (PSC)')).toBe('repair');
    expect(categoryForService('Motors & Airflow', 'Indoor (Evaporator) Coil Cleaning')).toBe('maintenance');
    expect(categoryForService('Heat Exchangers', 'Replace Heat Exchanger')).toBe('repair');
  });
});

describe('convertHousecall', () => {
  const result = convertHousecall({
    services: parseHousecallServices(SERVICES),
    materials: parseHousecallMaterials(MATERIALS),
    translations: TRANSLATIONS,
  });
  const byRef = Object.fromEntries(result.items.map((i) => [i.externalRef, i]));

  it('converts every row with unique, stable codes', () => {
    expect(result.items).toHaveLength(18);
    expect(new Set(result.items.map((i) => i.code)).size).toBe(18);
    expect(byRef.olit_1!.code).toBe('S-0077');
    expect(byRef.olit_2!.code).toBe('S-0070');
    expect(byRef.olit_3!.code).toBe('S-0004');
    // Same number as olit_3 after padding: falls back to the sequence, in file order.
    expect(byRef.olit_4!.code).toBe('S-9001');
    expect(byRef.olit_5!.code).toBe('S-9002');
    expect(byRef.pbmat_1!.code).toBe('M-0001');
    expect(byRef.pbmat_5!.code).toBe('M-0005');
    const again = convertHousecall({
      services: parseHousecallServices(SERVICES),
      materials: parseHousecallMaterials(MATERIALS),
      translations: TRANSLATIONS,
    });
    expect(again.items.map((i) => i.code)).toEqual(result.items.map((i) => i.code));
  });

  it('maps the special items onto the business items the seed created', () => {
    expect(byRef[HOUSECALL_SPECIAL.coldSnap]).toMatchObject({
      code: 'COLD-SNAP',
      replacesCode: 'COLD-SNAP',
      category: 'maintenance',
      unitPriceCents: 50_000,
      unitCostCents: 12_000,
      unit: 'visit',
    });
    expect(byRef[HOUSECALL_SPECIAL.diagnosticEstimateVisit]).toMatchObject({
      code: 'DIAG-RES',
      replacesCode: 'DIAG-RES',
      category: 'diagnostic',
      unitPriceCents: 10_593,
      memberDiscountEligible: false,
    });
    expect(byRef[HOUSECALL_SPECIAL.afterHoursDispatch]).toMatchObject({
      category: 'diagnostic',
      replacesCode: null,
      memberDiscountEligible: false,
      unitPriceCents: 17_500,
    });
    expect(byRef[HOUSECALL_SPECIAL.diagnosticCommercial]).toMatchObject({ category: 'commercial', memberDiscountEligible: false });
  });

  it('fills prices, costs, units, flags and descriptions', () => {
    expect(byRef.olit_1).toMatchObject({
      name: 'Replace Blower Motor',
      nameEs: 'Cambio de motor del soplador',
      description: 'Restore airflow.\n\nNew motor installed.',
      descriptionEs: 'Restablece el flujo de aire.',
      internalNotes: null,
      category: 'repair',
      subcategory: 'Blower Motors',
      unit: 'each',
      unitPriceCents: 90_950,
      unitCostCents: 19_632,
      taxable: false,
      memberDiscountEligible: true,
      partNumber: null,
      sortOrder: 1,
      source: 'service',
    });
    expect(byRef.olit_7).toMatchObject({ category: 'ductwork', unit: 'sq ft', unitPriceCents: 0 });
    expect(byRef.olit_8).toMatchObject({ category: 'installation', memberDiscountEligible: false, unitPriceCents: 950_000 });
    expect(byRef.olit_9).toMatchObject({ category: 'maintenance', unit: 'pair', unitCostCents: null, nameEs: null });
  });

  it('turns materials into the material category with subcategory, part number and supplier links', () => {
    expect(byRef.pbmat_1).toMatchObject({
      category: 'material',
      subcategory: 'Pleated filters 1 in',
      description: null,
      internalNotes: 'https://www.homedepot.com/p/HDX-318542672',
      unit: 'pack of 12',
      unitPriceCents: 24_500,
      unitCostCents: 14_000,
      memberDiscountEligible: true,
      partNumber: null,
      sortOrder: 1,
    });
    expect(byRef.pbmat_2).toMatchObject({
      nameEs: 'Capacitor doble 45/5 MFD 440V',
      description: 'TITAN HD PRCFD455A round dual run capacitor.',
      internalNotes: 'https://www.homedepot.com/p/TITAN-336140760',
      partNumber: 'PRCFD455A',
    });
    // Empty subcategory falls back to the Housecall category; "1 Gallon" becomes "gallon".
    expect(byRef.pbmat_3).toMatchObject({ subcategory: 'Chemicals', unit: 'gallon' });
    expect(byRef.pbmat_4).toMatchObject({ unitPriceCents: 0, unitCostCents: null, description: 'Quote on estimate.' });
    expect(result.unknownUnits).toEqual(['crate']);
    expect(result.warnings.some((w) => /no Spanish name/.test(w))).toBe(true);
  });

  it('imports everything as not taxable (the owner: taxes come later) and lists what the export marked taxable', () => {
    expect(result.items.every((i) => i.taxable === false)).toBe(true);
    expect(result.warnings.some((w) => /marked taxable/.test(w))).toBe(false);

    // The taxable column is the 9th; the fixtures write "false" there.
    const taxed = convertHousecall({
      services: parseHousecallServices(
        servicesCsv([
          svc('Coils', 'olit_t1', 'Taxed service', 'Charged with tax in Housecall.', '$100.00', '$10.00', 'each', 'Taxed_HVAC_SERVICE_0001').replace(',false,', ',TRUE,'),
          svc('Coils', 'olit_t2', 'Plain service', '', '$50.00', '', 'each', 'Plain_HVAC_SERVICE_0002'),
        ]),
      ),
      materials: parseHousecallMaterials(
        [MATERIALS_HEADER, mat('Filters', '', 'pbmat_t1', 'Taxed filter', '', '', '$9.00', '$4.00', 'each').replace(',false,', ',yes,')].join('\n'),
      ),
    });
    expect(taxed.items.map((i) => [i.externalRef, i.taxable])).toEqual([
      ['olit_t1', false],
      ['olit_t2', false],
      ['pbmat_t1', false],
    ]);
    expect(taxed.warnings).toContainEqual(
      expect.stringMatching(/^2 item\(s\) are marked taxable in the export but were imported as not taxable .*Taxed service, Taxed filter$/),
    );
  });

  it('skips rows without uuid or name and duplicate uuids', () => {
    const out = convertHousecall({
      services: parseHousecallServices(
        servicesCsv([
          svc('Coils', '', 'No uuid', '', '$1.00', '', '', ''),
          svc('Coils', 'olit_x', 'First', '', '$1.00', '', '', ''),
          svc('Coils', 'olit_x', 'Second', '', '$2.00', '', '', ''),
          svc('Coils', 'olit_y', 'Bad price', '', 'ten', '', '', ''),
        ]),
      ),
      materials: [],
    });
    expect(out.items.map((i) => i.name)).toEqual(['First', 'Bad price']);
    expect(out.items[1]!.unitPriceCents).toBe(0);
    expect(out.warnings).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/missing uuid or name/),
        expect.stringMatching(/duplicate uuid olit_x/),
        expect.stringMatching(/price "ten" is not an amount/),
      ]),
    );
  });
});

describe('housecallDerivedSettings', () => {
  it('uses the Diagnostic / Estimate Visit and the commercial diagnostics, never taxable, after-hours fixed at $175', () => {
    expect(housecallDerivedSettings(parseHousecallServices(SERVICES))).toEqual({
      diagnosticFeeCents: 10_593,
      diagnosticFeeTaxable: false,
      afterHoursFeeCents: 17_500,
      commercialDiagnosticFeeCents: 45_000,
      commercialEmergencyDiagnosticFeeCents: 60_000,
    });
  });

  it('falls back to the known numbers when the items are missing', () => {
    expect(housecallDerivedSettings()).toEqual({
      diagnosticFeeCents: 10_593,
      diagnosticFeeTaxable: false,
      afterHoursFeeCents: 17_500,
      commercialDiagnosticFeeCents: 45_000,
      commercialEmergencyDiagnosticFeeCents: 60_000,
    });
  });
});
