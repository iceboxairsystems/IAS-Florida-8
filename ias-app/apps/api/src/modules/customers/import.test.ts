import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CustomerImportResultDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { auditLog, customers, properties } from '../../db/schema';
import { mapHeaders, parseImportRow } from './import.service';

let t: TestContext;
let owner: TestActor;
let dispatcher: TestActor;

beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => {
  await t.reset();
  owner = await t.staff('owner');
  dispatcher = await t.staff('dispatcher');
});
afterAll(async () => t.close());

const runImport = (csv: string, dryRun: boolean, actor: TestActor | null = owner) =>
  t.app.inject({
    method: 'POST',
    url: '/api/v1/team/customers/import',
    ...(actor ? { headers: actor.headers } : {}),
    payload: { csv, dryRun },
  });

const HCP_CSV = [
  'Customer ID,First Name,Last Name,Company,Mobile Number,Home Number,Email,Address,Address 2,City,State,Zip,Notes,Lead Source',
  'hcp_1,Maria,Gonzalez,,(305) 555-0101,305-555-0102,Maria@Example.com,100 Ocean Dr,Apt 4,Miami Beach,FL,33139,"Has a dog, call first",Google',
  'hcp_2,,,Brickell Tower Condo,954-555-0199,,ops@brickell.com,"1 Brickell Ave, Miami, FL 33131",,,,,,',
  'hcp_3,Juan,Perez,,12345,,not-an-email,55 Main St,,Hialeah,,,,',
  'hcp_4,,,,,,,,,,,,,',
  'hcp_1,Maria,Gonzalez,,(305) 555-0101,,,200 Rental St,,Miami,FL,33130,,',
  ',,,,,,,,,,,,,',
].join('\r\n');

describe('mapHeaders', () => {
  it('recognizes Housecall Pro and common spreadsheet headers', () => {
    const map = mapHeaders([
      'Customer ID',
      'first_name',
      'LAST NAME',
      'Company Name',
      'Cell Phone',
      'Home Phone',
      'Work Number',
      'E-mail',
      'Street Address',
      'Unit',
      'City',
      'State',
      'ZIP Code',
      'Notes',
      'Preferred Language',
      'SMS Opt-In',
      'Tags',
    ]);
    expect(map.names).toEqual({
      externalRef: 'Customer ID',
      firstName: 'first_name',
      lastName: 'LAST NAME',
      companyName: 'Company Name',
      mobilePhone: 'Cell Phone',
      homePhone: 'Home Phone',
      workPhone: 'Work Number',
      email: 'E-mail',
      line1: 'Street Address',
      line2: 'Unit',
      city: 'City',
      state: 'State',
      zip: 'ZIP Code',
      notes: 'Notes',
      language: 'Preferred Language',
      smsConsent: 'SMS Opt-In',
    });
    expect(map.ignored).toEqual(['Tags']);
  });

  it('prefers the most specific column when several could match', () => {
    const map = mapHeaders(['ID', 'Name', 'Customer ID', 'Phone', 'Mobile']);
    expect(map.names.externalRef).toBe('Customer ID');
    expect(map.names.mobilePhone).toBe('Mobile');
    expect(map.names.displayName).toBe('Name');
    expect(map.ignored).toEqual(['ID', 'Phone']);
  });
});

describe('parseImportRow', () => {
  const map = mapHeaders([
    'Name',
    'Company',
    'Type',
    'Phone',
    'Home',
    'Email',
    'Address',
    'City',
    'Zip',
    'Language',
    'SMS Consent',
  ]);
  const row = (fields: string[]) => parseImportRow(fields, map, 2);

  it('splits a full name for homes and keeps companies whole', () => {
    expect(row(['Maria del Carmen Diaz', '', '', '', '', '', '', '', '', '', ''])).toMatchObject({
      type: 'residential',
      firstName: 'Maria del Carmen',
      lastName: 'Diaz',
      displayName: 'Maria del Carmen Diaz',
    });
    expect(row(['', 'Acme LLC', '', '', '', '', '', '', '', '', ''])).toMatchObject({
      type: 'commercial',
      companyName: 'Acme LLC',
      displayName: 'Acme LLC',
    });
    expect(
      row(['Pedro Ruiz', 'Ruiz Rentals', 'Commercial', '', '', '', '', '', '', '', '']),
    ).toMatchObject({
      type: 'commercial',
      displayName: 'Ruiz Rentals',
    });
  });

  it('normalizes phones and emails, keeping extras in the notes', () => {
    const r = row([
      'Ana Lopez',
      '',
      '',
      '305.555.0111',
      '+1 (786) 555-0112',
      'ANA@x.com; ana2@x.com',
      '',
      '',
      '',
      'Spanish',
      'yes',
    ]);
    expect(r).toMatchObject({
      phone: '+13055550111',
      email: 'ana@x.com',
      language: 'es',
      smsConsent: true,
      notes: 'Other phone: +17865550112\nOther email: ana2@x.com',
      errors: [],
      warnings: [],
    });
  });

  it('warns about invalid values and incomplete addresses but keeps the row', () => {
    const r = row(['Ana Lopez', '', '', '555-1234', '', 'nope', '12 Main St', '', '', '', 'Y']);
    expect(r.errors).toEqual([]);
    expect(r.phone).toBeNull();
    expect(r.email).toBeNull();
    expect(r.address).toBeNull();
    expect(r.smsConsent).toBe(false);
    expect(r.warnings).toHaveLength(4);
  });

  it('restores leading zeros and parses ZIP+4', () => {
    expect(
      row(['A B', '', '', '', '', '', '1 Elm St', 'Boston', '2134', '', '']).address,
    ).toMatchObject({ zip: '02134' });
    expect(
      row(['A B', '', '', '', '', '', '1 Elm St', 'Miami', '33139-1234', '', '']).address,
    ).toMatchObject({ zip: '33139' });
  });

  it('fails rows without any name', () => {
    expect(row(['', '', '', '3055550111', '', '', '', '', '', '', '']).errors).toEqual([
      'Missing name or company',
    ]);
  });
});

describe('POST /team/customers/import', () => {
  it('previews without writing anything', async () => {
    const res = await runImport(HCP_CSV, true);
    expect(res.statusCode).toBe(200);
    const result: CustomerImportResultDto = res.json();
    expect(result.dryRun).toBe(true);
    expect(result.totalRows).toBe(5);
    expect(result.summary).toEqual({ create: 3, update: 1, skip: 0, error: 1 });
    expect(result.columns.externalRef).toBe('Customer ID');
    expect(result.ignoredColumns).toEqual(['Lead Source']);
    expect(result.rows.map((r) => [r.line, r.action])).toEqual([
      [2, 'create'],
      [3, 'create'],
      [4, 'create'],
      [5, 'error'],
      [6, 'update'],
    ]);
    const [maria, tower, juan] = result.rows;
    expect(maria).toMatchObject({
      displayName: 'Maria Gonzalez',
      phone: '+13055550101',
      email: 'maria@example.com',
      address: '100 Ocean Dr, Apt 4, Miami Beach, FL 33139',
      externalRef: 'hcp_1',
      customerId: null,
    });
    expect(tower).toMatchObject({ type: 'commercial', address: '1 Brickell Ave, Miami, FL 33131' });
    expect(juan!.warnings.length).toBe(3);
    expect(await t.db.select().from(customers)).toEqual([]);
  });

  it('imports in one transaction and is idempotent when run again', async () => {
    const first = await runImport(HCP_CSV, false);
    expect(first.statusCode).toBe(200);
    const result: CustomerImportResultDto = first.json();
    expect(result.summary).toEqual({ create: 3, update: 1, skip: 0, error: 1 });
    expect(result.rows[0]!.customerId).toBeTruthy();
    expect(result.rows[4]!.customerId).toBe(result.rows[0]!.customerId);

    const rows = await t.db.select().from(customers).orderBy(customers.displayName);
    expect(rows.map((c) => c.displayName)).toEqual([
      'Brickell Tower Condo',
      'Juan Perez',
      'Maria Gonzalez',
    ]);
    const maria = rows.find((c) => c.externalRef === 'hcp_1')!;
    expect(maria).toMatchObject({
      phone: '+13055550101',
      email: 'maria@example.com',
      internalNotes: 'Has a dog, call first\nOther phone: +13055550102',
      createdById: owner.id,
      smsConsent: false,
    });
    const mariaProps = await t.db
      .select()
      .from(properties)
      .where(eq(properties.customerId, maria.id));
    expect(mariaProps.map((p) => [p.line1, p.zip, p.county, p.isBilling]).sort()).toEqual([
      ['100 Ocean Dr', '33139', 'miami_dade', true],
      ['200 Rental St', '33130', 'miami_dade', false],
    ]);
    const [audit] = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'customer.imported'));
    expect(audit!.metadata).toMatchObject({ rows: 5, create: 3, update: 1, error: 1 });

    const again = await runImport(HCP_CSV, false);
    expect(again.json().summary).toEqual({ create: 0, update: 0, skip: 4, error: 1 });
    expect(await t.db.select().from(customers)).toHaveLength(3);
    expect(await t.db.select().from(properties)).toHaveLength(3);
  });

  it('matches existing customers by phone and fills in blanks without overwriting', async () => {
    const existing = await t.customer({
      displayName: 'Maria G',
      phone: '+13055550101',
      email: null,
      externalRef: null,
    });
    const csv =
      'Customer ID,First Name,Last Name,Mobile Number,Email\nhcp_9,Maria,Gonzalez,3055550101,maria@example.com\n';
    const res = await runImport(csv, false);
    expect(res.json().rows[0]).toMatchObject({ action: 'update', customerId: existing.id });
    const [row] = await t.db.select().from(customers).where(eq(customers.id, existing.id));
    expect(row).toMatchObject({
      displayName: 'Maria G',
      email: 'maria@example.com',
      externalRef: 'hcp_9',
    });
  });

  it('keeps customers with the same phone apart when their Housecall Pro ids differ', async () => {
    const csv = [
      'Customer ID,Display Name,Phone',
      'hcp_a,Landlord One,3055550160',
      'hcp_b,Landlord Two,3055550160',
    ].join('\n');
    const res = await runImport(csv, false);
    expect(res.json().summary.create).toBe(2);
    expect(res.json().rows[1].warnings).toEqual([
      'Another customer has the same phone (different Housecall Pro id)',
    ]);
  });

  it('imports SMS consent only when the file has it and a phone exists, recording the source', async () => {
    const csv = 'Name,Phone,SMS Consent\nAna Lopez,3055550170,Yes\nBob Diaz,,Yes\n';
    const res = await runImport(csv, false);
    expect(res.statusCode).toBe(200);
    const [ana] = await t.db.select().from(customers).where(eq(customers.displayName, 'Ana Lopez'));
    expect(ana).toMatchObject({ smsConsent: true, smsConsentSource: 'import' });
    expect(ana!.smsConsentAt).toBeTruthy();
    const [bob] = await t.db.select().from(customers).where(eq(customers.displayName, 'Bob Diaz'));
    expect(bob!.smsConsent).toBe(false);
  });

  it('accepts semicolon-separated files', async () => {
    const res = await runImport('First Name;Last Name;Phone\nAna;Lopez;305 555 0180\n', true);
    expect(res.json().rows[0]).toMatchObject({
      action: 'create',
      displayName: 'Ana Lopez',
      phone: '+13055550180',
    });
  });

  it('rejects unreadable files', async () => {
    const noName = await runImport('Phone,Email\n3055550101,a@b.com\n', true);
    expect(noName.statusCode).toBe(400);
    expect(noName.json().error.message).toMatch(/name column/i);
    const unclosed = await runImport('Name,Notes\nAna,"never closed\n', true);
    expect(unclosed.statusCode).toBe(400);
    expect(unclosed.json().error.message).toMatch(/line 2/);
    const headerOnly = await runImport('Name,Phone\n', true);
    expect(headerOnly.statusCode).toBe(400);
    const empty = await runImport('', true);
    expect(empty.statusCode).toBe(400);
    const missingCsv = await t.app.inject({
      method: 'POST',
      url: '/api/v1/team/customers/import',
      headers: owner.headers,
      payload: { dryRun: true },
    });
    expect(missingCsv.json().error.fields.csv).toBeTruthy();
  });

  it('accepts files larger than the default 1 MB body limit', async () => {
    const lines = ['Customer ID,First Name,Last Name,Notes'];
    const filler = 'x'.repeat(400);
    for (let i = 0; i < 3000; i++) lines.push(`hcp_${i},Name${i},Last${i},${filler}`);
    const csv = lines.join('\n');
    expect(csv.length).toBeGreaterThan(1024 * 1024);
    const res = await runImport(csv, true);
    expect(res.statusCode).toBe(200);
    expect(res.json().summary.create).toBe(3000);
  });

  it('is owner-only', async () => {
    expect((await runImport(HCP_CSV, true, dispatcher)).statusCode).toBe(403);
    expect((await runImport(HCP_CSV, true, await t.staff('technician'))).statusCode).toBe(403);
    expect((await runImport(HCP_CSV, true, null)).statusCode).toBe(401);
  });
});
