import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { PriceBookImportResult, PriceBookItemDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { priceBookItems } from '../../db/schema';
import { BUSINESS_ITEMS, STARTER_ITEMS, seedPriceBook } from './seed';

let t: TestContext;
let owner: TestActor;
let dispatcher: TestActor;
let technician: TestActor;

beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => {
  await t.reset();
  owner = await t.staff('owner');
  dispatcher = await t.staff('dispatcher');
  technician = await t.staff('technician');
});
afterAll(async () => t.close());

const url = '/api/v1/team/pricebook';

async function createItem(body: Record<string, unknown>, actor = owner) {
  return t.app.inject({ method: 'POST', url, headers: actor.headers, payload: body });
}

const capacitor = {
  code: 'CAP-45',
  name: 'Dual run capacitor 45/5',
  nameEs: 'Capacitor doble 45/5',
  category: 'repair',
  subcategory: 'Dual run capacitor',
  partNumber: 'PRCFD455A',
  internalNotes: 'https://www.homedepot.com/p/336140760',
  unitPriceCents: 28500,
  unitCostCents: 3500,
  taxable: true,
};

async function importCsv(csv: string, dryRun = false): Promise<PriceBookImportResult> {
  const res = await t.app.inject({
    method: 'POST',
    url: `${url}/import`,
    headers: owner.headers,
    payload: { csv, dryRun },
  });
  expect(res.statusCode).toBe(200);
  return res.json();
}

describe('price book CRUD', () => {
  it('lets the owner create an item and shows costs and internal notes only to the owner', async () => {
    const created = await createItem(capacitor);
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      unitCostCents: 3500,
      subcategory: 'Dual run capacitor',
      partNumber: 'PRCFD455A',
      internalNotes: 'https://www.homedepot.com/p/336140760',
    });

    const asOwner = await t.app.inject({ method: 'GET', url, headers: owner.headers });
    expect(asOwner.json().items[0]).toMatchObject({ unitCostCents: 3500, internalNotes: 'https://www.homedepot.com/p/336140760' });

    for (const actor of [dispatcher, technician]) {
      const res = await t.app.inject({ method: 'GET', url, headers: actor.headers });
      expect(res.statusCode).toBe(200);
      const item: PriceBookItemDto = res.json().items[0];
      expect(item.code).toBe('CAP-45');
      expect(item.subcategory).toBe('Dual run capacitor');
      expect(item.partNumber).toBe('PRCFD455A');
      expect('unitCostCents' in item).toBe(false);
      expect('internalNotes' in item).toBe(false);
      const one = await t.app.inject({
        method: 'GET',
        url: `${url}/${item.id}`,
        headers: actor.headers,
      });
      expect('unitCostCents' in one.json()).toBe(false);
      expect('internalNotes' in one.json()).toBe(false);
    }
  });

  it('requires sign-in and the owner role to change the price book', async () => {
    expect((await t.app.inject({ method: 'GET', url })).statusCode).toBe(401);
    expect((await createItem(capacitor, dispatcher)).statusCode).toBe(403);
    expect((await createItem(capacitor, technician)).statusCode).toBe(403);
    const portal = await t.portalUser((await t.customer()).id);
    expect((await t.app.inject({ method: 'GET', url, headers: portal.headers })).statusCode).toBe(
      401,
    );
  });

  it('validates input and rejects duplicate codes regardless of case', async () => {
    const bad = await createItem({ ...capacitor, unitPriceCents: -5, category: 'nope' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.fields).toHaveProperty('unitPriceCents');
    expect(bad.json().error.fields).toHaveProperty('category');
    expect((await createItem(capacitor)).statusCode).toBe(201);
    const dup = await createItem({ ...capacitor, code: 'cap-45' });
    expect(dup.statusCode).toBe(409);
  });

  it('searches, filters by category and hides inactive items by default', async () => {
    await createItem(capacitor);
    await createItem({
      code: 'R410A',
      name: 'Refrigerant R-410A',
      category: 'material',
      unit: 'lb',
      unitPriceCents: 9500,
    });
    const filter = await createItem({
      code: 'FILTER',
      name: 'Filter 1 inch',
      category: 'material',
      unitPriceCents: 2500,
    });

    const search = await t.app.inject({
      method: 'GET',
      url: `${url}?q=capacitor`,
      headers: owner.headers,
    });
    expect(search.json().items.map((i: PriceBookItemDto) => i.code)).toEqual(['CAP-45']);
    const spanish = await t.app.inject({
      method: 'GET',
      url: `${url}?q=doble`,
      headers: owner.headers,
    });
    expect(spanish.json().items).toHaveLength(1);
    const byPart = await t.app.inject({
      method: 'GET',
      url: `${url}?q=prcfd455`,
      headers: technician.headers,
    });
    expect(byPart.json().items.map((i: PriceBookItemDto) => i.code)).toEqual(['CAP-45']);
    const bySubcategory = await t.app.inject({
      method: 'GET',
      url: `${url}?q=dual%20run%20cap`,
      headers: owner.headers,
    });
    expect(bySubcategory.json().items).toHaveLength(1);
    const wildcard = await t.app.inject({
      method: 'GET',
      url: `${url}?q=%25`,
      headers: owner.headers,
    });
    expect(wildcard.json().items).toHaveLength(0);

    const materials = await t.app.inject({
      method: 'GET',
      url: `${url}?category=material`,
      headers: owner.headers,
    });
    expect(materials.json().items).toHaveLength(2);

    const del = await t.app.inject({
      method: 'DELETE',
      url: `${url}/${filter.json().id}`,
      headers: owner.headers,
    });
    expect(del.statusCode).toBe(200);
    expect(del.json().active).toBe(false);
    const active = await t.app.inject({ method: 'GET', url, headers: owner.headers });
    expect(active.json().items).toHaveLength(2);
    const all = await t.app.inject({
      method: 'GET',
      url: `${url}?active=all`,
      headers: owner.headers,
    });
    expect(all.json().items).toHaveLength(3);
  });

  it('paginates with a cursor', async () => {
    for (let i = 0; i < 5; i++)
      await createItem({
        code: `X${i}`,
        name: `Item ${i}`,
        category: 'other',
        unitPriceCents: 100,
      });
    const first = await t.app.inject({
      method: 'GET',
      url: `${url}?limit=3`,
      headers: owner.headers,
    });
    expect(first.json().items).toHaveLength(3);
    const second = await t.app.inject({
      method: 'GET',
      url: `${url}?limit=3&cursor=${first.json().nextCursor}`,
      headers: owner.headers,
    });
    expect(second.json().items).toHaveLength(2);
    expect(second.json().nextCursor).toBeNull();
  });

  it('updates an item and returns 404 for unknown ids', async () => {
    const created = await createItem(capacitor);
    const res = await t.app.inject({
      method: 'PATCH',
      url: `${url}/${created.json().id}`,
      headers: owner.headers,
      payload: { unitPriceCents: 29900, unitCostCents: null },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().unitPriceCents).toBe(29900);
    expect(res.json().unitCostCents).toBeNull();
    const missing = await t.app.inject({
      method: 'PATCH',
      url: `${url}/00000000-0000-4000-8000-000000000000`,
      headers: owner.headers,
      payload: { name: 'x' },
    });
    expect(missing.statusCode).toBe(404);
    const empty = await t.app.inject({
      method: 'PATCH',
      url: `${url}/${created.json().id}`,
      headers: owner.headers,
      payload: {},
    });
    expect(empty.statusCode).toBe(400);
  });
});

describe('price book import', () => {
  const header =
    'code,name,name_es,category,unit,price,cost,taxable,member_discount_eligible,active';

  it('previews without writing, then applies, and a second run changes nothing', async () => {
    const csv = [
      header,
      'CAP-45,Dual run capacitor 45/5,Capacitor doble 45/5,repair,each,285.00,35.00,yes,yes,yes',
      'LAB-HR,Labor,Mano de obra,repair,hour,$125,,no,yes,yes',
      'R410A,"Refrigerant R-410A, per lb","Refrigerante R-410A, por libra",material,lb,95,40.5,true,true,true',
    ].join('\n');

    const preview = await importCsv(csv, true);
    expect(preview).toMatchObject({ dryRun: true, applied: false, created: 3, errorCount: 0 });
    expect(await t.db.select().from(priceBookItems)).toHaveLength(0);

    const applied = await importCsv(csv);
    expect(applied).toMatchObject({ applied: true, created: 3, updated: 0 });
    const rows = await t.db.select().from(priceBookItems);
    const r410 = rows.find((r) => r.code === 'R410A')!;
    expect(r410).toMatchObject({
      name: 'Refrigerant R-410A, per lb',
      unitPriceCents: 9500,
      unitCostCents: 4050,
      unit: 'lb',
    });
    expect(rows.find((r) => r.code === 'LAB-HR')).toMatchObject({
      unitPriceCents: 12500,
      unitCostCents: null,
      taxable: false,
    });

    const again = await importCsv(csv);
    expect(again).toMatchObject({ applied: true, created: 0, updated: 0, unchanged: 3 });
  });

  it('updates existing items by code and reports which fields change', async () => {
    await createItem(capacitor);
    const result = await importCsv(
      `${header}\ncap-45,Dual run capacitor 45/5,Capacitor doble 45/5,repair,each,299.99,35,yes,yes,yes`,
    );
    expect(result.updated).toBe(1);
    expect(result.rows[0]!.changes).toEqual(expect.arrayContaining(['code', 'price']));
    const [row] = await t.db.select().from(priceBookItems);
    expect(row).toMatchObject({ code: 'cap-45', unitPriceCents: 29999 });
  });

  it('reads Excel files: BOM, semicolons, CRLF, quotes, line breaks and Spanish headers', async () => {
    const csv =
      '\uFEFFcódigo;nombre;nombre_es;categoría;unidad;precio;costo;impuesto;descuento_miembro;activo\r\n' +
      'UV-1;"UV light ""germicidal""";"Lámpara UV\r\ngermicida";Calidad del aire;each;495;;sí;sí;sí\r\n' +
      'TST-1;Thermostat;Termostato;termostato;each;"1,250.00";;no;no;no\r\n';
    const result = await importCsv(csv);
    expect(result.errorCount).toBe(0);
    expect(result.applied).toBe(true);
    const rows = await t.db.select().from(priceBookItems);
    const uv = rows.find((r) => r.code === 'UV-1')!;
    expect(uv).toMatchObject({
      name: 'UV light "germicidal"',
      nameEs: 'Lámpara UV\r\ngermicida',
      category: 'air_quality',
      taxable: true,
    });
    expect(rows.find((r) => r.code === 'TST-1')).toMatchObject({
      unitPriceCents: 125000,
      active: false,
      category: 'thermostat',
    });
  });

  it('rejects the whole file when any row is wrong, with a message per row', async () => {
    const csv = [
      header,
      'OK-1,Good item,,repair,each,10,,yes,yes,yes',
      'BAD-1,Bad price,,repair,each,ten dollars,,yes,yes,yes',
      'BAD-2,Bad category,,plumbing,each,10,,yes,yes,yes',
      'OK-1,Duplicate,,repair,each,10,,yes,yes,yes',
      ',No code,,repair,each,10,,yes,yes,yes',
      'BAD-3,Bad flag,,repair,each,10,,maybe,yes,yes',
      'BAD-4,Extra values,,repair,each,10,,yes,yes,yes,surprise',
    ].join('\n');
    const result = await importCsv(csv);
    expect(result.applied).toBe(false);
    expect(result.errorCount).toBe(6);
    const byRow = Object.fromEntries(result.rows.map((r) => [r.row, r]));
    expect(byRow[3]!.errors[0]).toMatch(/price/);
    expect(byRow[4]!.errors[0]).toMatch(/category/);
    expect(byRow[5]!.errors[0]).toMatch(/repeated \(also on line 2\)/);
    expect(byRow[6]!.errors[0]).toMatch(/code/);
    expect(byRow[7]!.errors[0]).toMatch(/taxable/);
    expect(byRow[8]!.errors[0]).toMatch(/more values/);
    expect(await t.db.select().from(priceBookItems)).toHaveLength(0);
  });

  it('reports file problems: missing columns, unclosed quotes, empty files', async () => {
    const missing = await importCsv('code,name\nA,B');
    expect(missing.fileErrors[0]).toMatch(/Missing columns: category, price/);
    const unclosed = await importCsv(`${header}\nA,"Broken,,repair,each,1,,,,`);
    expect(unclosed.fileErrors[0]).toMatch(/never closed/);
    const blank = await importCsv('\n\n');
    expect(blank.fileErrors[0]).toMatch(/empty/);
    const res = await t.app.inject({
      method: 'POST',
      url: `${url}/import`,
      headers: owner.headers,
      payload: { csv: '' },
    });
    expect(res.statusCode).toBe(400);
    const forbidden = await t.app.inject({
      method: 'POST',
      url: `${url}/import`,
      headers: dispatcher.headers,
      payload: { csv: header },
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it('reads subcategory, part number and internal notes', async () => {
    const result = await importCsv(
      'code,name,category,price,subcategory,part_number,internal_notes\n' +
        'CAP-45,Dual run capacitor 45/5,repair,285,Dual run capacitor,PRCFD455A,https://supplier.example/p/1',
    );
    expect(result).toMatchObject({ applied: true, created: 1 });
    const [row] = await t.db.select().from(priceBookItems);
    expect(row).toMatchObject({
      subcategory: 'Dual run capacitor',
      partNumber: 'PRCFD455A',
      internalNotes: 'https://supplier.example/p/1',
    });
    const update = await importCsv('code,name,category,price,subcategory,part_number\nCAP-45,Dual run capacitor 45/5,repair,285,Capacitors,');
    expect(update.rows[0]!.changes).toEqual(['subcategory', 'part_number']);
    const [after] = await t.db.select().from(priceBookItems);
    expect(after).toMatchObject({ subcategory: 'Capacitors', partNumber: null, internalNotes: 'https://supplier.example/p/1' });
  });

  it('keeps existing values for columns the file does not have', async () => {
    await createItem(capacitor);
    const result = await importCsv(
      'code,name,category,price\nCAP-45,Dual run capacitor 45/5,repair,285',
    );
    expect(result.unchanged).toBe(1);
    const [row] = await t.db.select().from(priceBookItems);
    expect(row).toMatchObject({
      unitCostCents: 3500,
      nameEs: 'Capacitor doble 45/5',
      taxable: true,
    });
  });
});

describe('price book export', () => {
  it('exports a spreadsheet with BOM, costs for the owner and neutralized formulas, that imports back unchanged', async () => {
    await createItem(capacitor);
    await createItem({
      code: 'EVIL',
      name: '=HYPERLINK("http://x","click")',
      nameEs: '+cmd',
      category: 'other',
      unitPriceCents: 100,
    });
    const res = await t.app.inject({
      method: 'GET',
      url: `${url}/export.csv`,
      headers: owner.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(
      /attachment; filename="ias-pricebook-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    const body = res.body;
    expect(body.charCodeAt(0)).toBe(0xfeff);
    expect(body).toContain(
      'code,name,name_es,category,unit,price,cost,taxable,member_discount_eligible,active,subcategory,part_number,description,description_es,internal_notes',
    );
    expect(body).toContain(
      'CAP-45,Dual run capacitor 45/5,Capacitor doble 45/5,repair,each,285.00,35.00,true,true,true,Dual run capacitor,PRCFD455A,,,https://www.homedepot.com/p/336140760',
    );
    expect(body).toContain(`"'=HYPERLINK(""http://x"",""click"")",'+cmd`);

    // Neutralized formulas are text, so re-importing the export of a clean item changes nothing.
    await t.db.delete(priceBookItems).where(eq(priceBookItems.code, 'EVIL'));
    const clean = await t.app.inject({
      method: 'GET',
      url: `${url}/export.csv`,
      headers: owner.headers,
    });
    const result = await importCsv(clean.body);
    expect(result).toMatchObject({ errorCount: 0, unchanged: 1, created: 0, updated: 0 });
  });

  it('is limited to people who can run exports', async () => {
    expect(
      (await t.app.inject({ method: 'GET', url: `${url}/export.csv`, headers: dispatcher.headers }))
        .statusCode,
    ).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: `${url}/export.csv` })).statusCode).toBe(401);
  });
});

describe('seedPriceBook', () => {
  it('adds the business plans and the starter list once, without overwriting owner changes', async () => {
    await seedPriceBook(t.db);
    const rows = await t.db.select().from(priceBookItems);
    expect(rows).toHaveLength(BUSINESS_ITEMS.length + STARTER_ITEMS.length);
    expect(rows.find((r) => r.code === 'DIAG-RES')).toMatchObject({
      unitPriceCents: 9900,
      taxable: true,
      category: 'diagnostic',
    });
    expect(rows.find((r) => r.code === 'COLD-SNAP')).toMatchObject({ unitPriceCents: 50000 });
    expect(rows.find((r) => r.code === 'DEEP-FREEZE')).toMatchObject({
      unitPriceCents: 4900,
      category: 'plan',
    });
    expect(rows.find((r) => r.code === 'GLACIER')).toMatchObject({
      unitPriceCents: 0,
      category: 'commercial',
    });
    expect(rows.every((r) => r.unitCostCents === null)).toBe(true);
    expect(rows.every((r) => r.nameEs)).toBe(true);

    await t.db
      .update(priceBookItems)
      .set({ unitPriceCents: 55000 })
      .where(eq(priceBookItems.code, 'COLD-SNAP'));
    await seedPriceBook(t.db);
    const again = await t.db.select().from(priceBookItems);
    expect(again).toHaveLength(rows.length);
    expect(again.find((r) => r.code === 'COLD-SNAP')!.unitPriceCents).toBe(55000);
  });
});
