/**
 * Customer import from a Housecall Pro (or any spreadsheet) CSV export.
 *
 * - Headers are detected flexibly ("First Name", "first_name", "Mobile Number"...).
 * - A dry run returns the preview and per-row errors without writing anything.
 * - The real run is one transaction and is idempotent: rows are matched to
 *   existing customers by Housecall Pro id (externalRef), then phone, then
 *   email, then name + address. Matched customers only get blanks filled in
 *   and new addresses added; nothing already in the app is overwritten.
 */
import { asc, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import {
  CUSTOMER_IMPORT_FIELDS,
  CUSTOMER_IMPORT_MAX_ROWS,
  normalizeEmail,
  normalizeUsPhone,
  type CustomerImportAction,
  type CustomerImportField,
  type CustomerImportResultDto,
  type CustomerImportRowDto,
  type CustomerType,
  type Language,
} from '@ias/shared';
import { z } from 'zod';
import type { DbOrTx } from '../../db/client';
import { customers, properties } from '../../db/schema';
import { audit } from '../../lib/audit';
import { badRequest } from '../../lib/errors';
import { formatAddress, guessCountyFromZip } from './address';
import { CsvParseError, detectDelimiter, parseCsvRecords } from './csv';
import { runAll } from './run-all';
import { computeDisplayName } from './service';

/** Normalized header (lower-case letters and digits only) -> field. Earlier aliases win. */
const HEADER_ALIASES: Record<CustomerImportField, string[]> = {
  externalRef: [
    'customerid',
    'hcpid',
    'housecallproid',
    'housecallprocustomerid',
    'clientid',
    'externalid',
    'externalref',
    'id',
  ],
  type: ['customertype', 'clienttype', 'accounttype', 'type'],
  firstName: ['firstname', 'customerfirstname', 'givenname', 'first'],
  lastName: ['lastname', 'customerlastname', 'surname', 'familyname', 'last'],
  displayName: ['displayname', 'customername', 'fullname', 'clientname', 'name', 'customer'],
  companyName: ['company', 'companyname', 'businessname', 'business', 'organization'],
  mobilePhone: [
    'mobilenumber',
    'mobilephone',
    'mobile',
    'cellphone',
    'cellnumber',
    'cell',
    'phone',
    'phonenumber',
    'primaryphone',
  ],
  homePhone: ['homenumber', 'homephone', 'home', 'landline'],
  workPhone: ['worknumber', 'workphone', 'officephone', 'officenumber', 'businessphone'],
  email: ['email', 'emailaddress', 'primaryemail', 'emails', 'mail'],
  line1: [
    'address',
    'street',
    'streetaddress',
    'address1',
    'addressline1',
    'street1',
    'streetline1',
    'serviceaddress',
    'addressstreet',
    'billingaddress',
  ],
  line2: [
    'address2',
    'addressline2',
    'street2',
    'streetline2',
    'unit',
    'apt',
    'aptsuite',
    'suite',
    'addressunit',
  ],
  city: ['city', 'addresscity', 'town'],
  state: ['state', 'addressstate', 'province', 'region'],
  zip: ['zip', 'zipcode', 'postalcode', 'zippostalcode', 'postcode', 'addresszip'],
  notes: ['notes', 'note', 'customernotes', 'privatenotes', 'comments'],
  language: ['language', 'preferredlanguage', 'lang'],
  smsConsent: [
    'smsconsent',
    'textconsent',
    'smsoptin',
    'textoptin',
    'notificationsenabled',
    'smsnotifications',
    'textnotifications',
    'textmessages',
  ],
};

const normalizeHeader = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface ColumnMap {
  columns: Partial<Record<CustomerImportField, number>>;
  names: Partial<Record<CustomerImportField, string>>;
  ignored: string[];
}

/** Maps CSV headers to import fields. */
export function mapHeaders(headers: string[]): ColumnMap {
  const normalized = headers.map(normalizeHeader);
  const used = new Set<number>();
  const columns: ColumnMap['columns'] = {};
  const names: ColumnMap['names'] = {};
  // Most specific aliases first across all fields, so "Customer Id" isn't taken by a looser alias.
  const maxAliases = Math.max(...Object.values(HEADER_ALIASES).map((a) => a.length));
  for (let rank = 0; rank < maxAliases; rank++) {
    for (const field of CUSTOMER_IMPORT_FIELDS) {
      if (columns[field] !== undefined) continue;
      const alias = HEADER_ALIASES[field][rank];
      if (!alias) continue;
      const index = normalized.findIndex((n, i) => n === alias && !used.has(i));
      if (index >= 0) {
        columns[field] = index;
        names[field] = headers[index]!.trim();
        used.add(index);
      }
    }
  }
  const ignored = headers.filter((h, i) => !used.has(i) && h.trim() !== '').map((h) => h.trim());
  return { columns, names, ignored };
}

// ---------------------------------------------------------------------------
// Row parsing
// ---------------------------------------------------------------------------

interface ParsedAddress {
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  zip: string;
}

export interface ParsedRow {
  line: number;
  externalRef: string | null;
  type: CustomerType;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  displayName: string;
  phone: string | null;
  email: string | null;
  language: Language;
  smsConsent: boolean;
  notes: string | null;
  address: ParsedAddress | null;
  errors: string[];
  warnings: string[];
}

const TRUTHY = /^(true|yes|y|1|si|sí|x|on|enabled|opted ?in)$/i;
const ONE_LINE_ADDRESS = /^(.+?),\s*([^,]+?),\s*([A-Za-z]{2})\.?\s+(\d{5})(?:-\d{4})?$/;
const emailCheck = z.email();

const clip = (value: string, max: number) => (value.length > max ? value.slice(0, max) : value);

/** Turns one CSV record into a customer candidate with errors and warnings. */
export function parseImportRow(fields: string[], map: ColumnMap, line: number): ParsedRow {
  const get = (field: CustomerImportField): string => {
    const index = map.columns[field];
    return index === undefined ? '' : (fields[index] ?? '').trim();
  };
  const errors: string[] = [];
  const warnings: string[] = [];
  const extraNotes: string[] = [];

  let firstName = clip(get('firstName'), 80) || null;
  let lastName = clip(get('lastName'), 80) || null;
  let companyName = clip(get('companyName'), 150) || null;
  const fullName = clip(get('displayName'), 160);

  const typeText = get('type').toLowerCase();
  let type: CustomerType;
  if (/commercial|business|company|corporate/.test(typeText)) type = 'commercial';
  else if (/residential|home|house|homeowner/.test(typeText)) type = 'residential';
  else type = companyName && !firstName && !lastName ? 'commercial' : 'residential';

  if (type === 'residential' && !firstName && !lastName && fullName) {
    const parts = fullName.split(/\s+/);
    if (parts.length === 1) firstName = parts[0]!;
    else {
      lastName = parts.pop()!;
      firstName = parts.join(' ');
    }
  }
  if (type === 'commercial' && !companyName) {
    companyName = fullName || [firstName, lastName].filter(Boolean).join(' ') || null;
  }
  const displayName = computeDisplayName(type, { firstName, lastName, companyName });
  if (!displayName) errors.push('Missing name or company');

  // Phones: the first valid number is the customer's; the rest go to the notes.
  let phone: string | null = null;
  for (const field of ['mobilePhone', 'homePhone', 'workPhone'] as const) {
    const raw = get(field);
    if (!raw) continue;
    const normalized = normalizeUsPhone(raw);
    if (!normalized)
      warnings.push(`Phone "${clip(raw, 40)}" is not a valid US number and was left out`);
    else if (!phone) phone = normalized;
    else if (normalized !== phone) extraNotes.push(`Other phone: ${normalized}`);
  }

  // Emails: a cell may hold several, separated by commas, semicolons or spaces.
  let email: string | null = null;
  for (const raw of get('email')
    .split(/[\s,;]+/)
    .filter(Boolean)) {
    if (raw.length > 254 || !emailCheck.safeParse(raw).success) {
      warnings.push(`Email "${clip(raw, 60)}" is not valid and was left out`);
      continue;
    }
    const normalized = normalizeEmail(raw);
    if (!email) email = normalized;
    else if (normalized !== email) extraNotes.push(`Other email: ${normalized}`);
  }

  // Address: separate columns, or one "street, city, ST 12345" column.
  let address: ParsedAddress | null = null;
  let line1 = get('line1');
  let city = get('city');
  let state = get('state').toUpperCase();
  let zip = get('zip');
  const line2 = get('line2') || null;
  if (line1 && (!city || !zip)) {
    const m = ONE_LINE_ADDRESS.exec(line1);
    if (m) {
      line1 = m[1]!.trim();
      city ||= m[2]!.trim();
      state ||= m[3]!.toUpperCase();
      zip ||= m[4]!;
    }
  }
  if (/^\d{4}$/.test(zip)) zip = `0${zip}`; // spreadsheets drop leading zeros
  const zipMatch = /^(\d{5})(?:-?\d{4})?$/.exec(zip);
  if (line1 || city || zip) {
    if (line1 && city && zipMatch) {
      if (state && !/^[A-Z]{2}$/.test(state)) {
        warnings.push(`State "${clip(state, 20)}" is not a 2-letter code; FL was used`);
        state = 'FL';
      }
      address = {
        line1: clip(line1, 200),
        line2: line2 ? clip(line2, 100) : null,
        city: clip(city, 100),
        state: state || 'FL',
        zip: zipMatch[1]!,
      };
    } else {
      warnings.push(
        'The address is incomplete (street, city and 5-digit ZIP are needed) and was left out',
      );
    }
  }

  const languageText = get('language').toLowerCase();
  const language: Language = /^(es|spa|esp)/.test(languageText) ? 'es' : 'en';

  const consentText = get('smsConsent');
  let smsConsent = TRUTHY.test(consentText);
  if (smsConsent && !phone) {
    smsConsent = false;
    warnings.push('Text-message consent was left out because there is no valid phone');
  }

  const notesParts = [get('notes'), ...extraNotes].filter(Boolean);
  let notes = notesParts.length ? notesParts.join('\n') : null;
  if (notes && notes.length > 5000) {
    notes = notes.slice(0, 5000);
    warnings.push('Notes were cut to 5000 characters');
  }

  return {
    line,
    externalRef: clip(get('externalRef'), 100) || null,
    type,
    firstName,
    lastName,
    companyName,
    displayName,
    phone,
    email,
    language,
    smsConsent,
    notes,
    address,
    errors,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Matching and import
// ---------------------------------------------------------------------------

interface KnownCustomer {
  /** Real id, or null for a customer created earlier in a dry run. */
  id: string | null;
  key: string;
  externalRef: string | null;
  phone: string | null;
  email: string | null;
  addresses: Set<string>;
}

const addressKey = (a: { line1: string; zip: string }) =>
  `${a.line1.toLowerCase().replace(/[^a-z0-9]/g, '')}|${a.zip.slice(0, 5)}`;
const nameKey = (name: string) => name.toLowerCase().replace(/\s+/g, ' ').trim();

class CustomerIndex {
  readonly byRef = new Map<string, KnownCustomer>();
  readonly byPhone = new Map<string, KnownCustomer>();
  readonly byEmail = new Map<string, KnownCustomer>();
  readonly byNameAddress = new Map<string, KnownCustomer>();
  readonly byNameOnly = new Map<string, KnownCustomer>();

  add(c: KnownCustomer, name: string): void {
    if (c.externalRef && !this.byRef.has(c.externalRef)) this.byRef.set(c.externalRef, c);
    if (c.phone && !this.byPhone.has(c.phone)) this.byPhone.set(c.phone, c);
    if (c.email && !this.byEmail.has(c.email)) this.byEmail.set(c.email, c);
    for (const a of c.addresses) this.addAddress(c, name, a);
    // Only customers without any contact data can be matched by name alone.
    if (!c.phone && !c.email && !c.externalRef && !this.byNameOnly.has(nameKey(name))) {
      this.byNameOnly.set(nameKey(name), c);
    }
  }

  addAddress(c: KnownCustomer, name: string, key: string): void {
    c.addresses.add(key);
    const k = `${nameKey(name)}#${key}`;
    if (!this.byNameAddress.has(k)) this.byNameAddress.set(k, c);
  }

  match(row: ParsedRow): KnownCustomer | null {
    if (row.externalRef) {
      const byRef = this.byRef.get(row.externalRef);
      if (byRef) return byRef;
    }
    // Same phone/email but a different Housecall Pro id = a different customer (e.g. a landlord's accounts).
    const compatible = (c: KnownCustomer | undefined) =>
      c && (!row.externalRef || !c.externalRef || c.externalRef === row.externalRef) ? c : null;
    if (row.phone) {
      const c = compatible(this.byPhone.get(row.phone));
      if (c) return c;
    }
    if (row.email) {
      const c = compatible(this.byEmail.get(row.email));
      if (c) return c;
    }
    if (row.address) {
      const c = compatible(
        this.byNameAddress.get(`${nameKey(row.displayName)}#${addressKey(row.address)}`),
      );
      if (c) return c;
    }
    if (!row.phone && !row.email && !row.externalRef && !row.address) {
      return this.byNameOnly.get(nameKey(row.displayName)) ?? null;
    }
    return null;
  }
}

async function loadIndex(db: DbOrTx): Promise<CustomerIndex> {
  const index = new CustomerIndex();
  const [customerRows, propertyRows] = await runAll(
    db,
    () =>
      db
        .select({
          id: customers.id,
          displayName: customers.displayName,
          externalRef: customers.externalRef,
          phone: customers.phone,
          email: customers.email,
        })
        .from(customers)
        .orderBy(asc(customers.createdAt)),
    () =>
      db
        .select({ customerId: properties.customerId, line1: properties.line1, zip: properties.zip })
        .from(properties),
  );
  const addressesBy = new Map<string, Set<string>>();
  for (const p of propertyRows) {
    const set = addressesBy.get(p.customerId) ?? new Set<string>();
    set.add(addressKey(p));
    addressesBy.set(p.customerId, set);
  }
  for (const c of customerRows) {
    index.add(
      {
        id: c.id,
        key: c.id,
        externalRef: c.externalRef,
        phone: c.phone,
        email: c.email,
        addresses: addressesBy.get(c.id) ?? new Set(),
      },
      c.displayName,
    );
  }
  return index;
}

const emptySummary = (): Record<CustomerImportAction, number> => ({
  create: 0,
  update: 0,
  skip: 0,
  error: 0,
});

/**
 * Previews (dryRun) or runs an import. Call the real run inside a transaction:
 * either every valid row is imported or none is.
 */
export async function importCustomers(
  tx: DbOrTx,
  request: FastifyRequest | null,
  input: { csv: string; dryRun: boolean },
  staffId: string | null,
): Promise<CustomerImportResultDto> {
  let records;
  try {
    records = parseCsvRecords(input.csv, {
      delimiter: detectDelimiter(input.csv),
      maxRecords: CUSTOMER_IMPORT_MAX_ROWS + 1,
    });
  } catch (error) {
    if (error instanceof CsvParseError) {
      throw badRequest(`The file could not be read (line ${error.line}): ${error.message}`);
    }
    throw error;
  }
  const header = records.shift();
  if (!header || header.fields.every((f) => f.trim() === ''))
    throw badRequest('The file has no header row');
  const map = mapHeaders(header.fields);
  const hasName =
    map.columns.firstName !== undefined ||
    map.columns.lastName !== undefined ||
    map.columns.displayName !== undefined ||
    map.columns.companyName !== undefined;
  if (!hasName) {
    throw badRequest(
      'No name column found. The file needs a "First Name"/"Last Name", "Name" or "Company" column.',
    );
  }
  const dataRecords = records.filter((r) => r.fields.some((f) => f.trim() !== ''));
  if (dataRecords.length === 0) throw badRequest('The file has no customers');

  const index = await loadIndex(tx);
  const summary = emptySummary();
  const rows: CustomerImportRowDto[] = [];
  const now = new Date();
  let consentImported = 0;

  for (const record of dataRecords) {
    const parsed = parseImportRow(record.fields, map, record.line);
    const base = {
      line: parsed.line,
      type: parsed.type,
      displayName: parsed.displayName || null,
      phone: parsed.phone,
      email: parsed.email,
      address: parsed.address ? formatAddress(parsed.address) : null,
      externalRef: parsed.externalRef,
      errors: parsed.errors,
      warnings: parsed.warnings,
    };
    if (parsed.errors.length) {
      summary.error++;
      rows.push({ ...base, action: 'error', customerId: null });
      continue;
    }

    const existing = index.match(parsed);
    if (existing) {
      const fill: Partial<typeof customers.$inferInsert> = {};
      if (parsed.externalRef && !existing.externalRef && !index.byRef.has(parsed.externalRef)) {
        fill.externalRef = parsed.externalRef;
      }
      if (parsed.phone && !existing.phone) fill.phone = parsed.phone;
      if (parsed.email && !existing.email) fill.email = parsed.email;
      const newAddress =
        parsed.address && !existing.addresses.has(addressKey(parsed.address))
          ? parsed.address
          : null;
      const changed = Object.keys(fill).length > 0 || newAddress !== null;

      if (changed && !input.dryRun && existing.id) {
        if (Object.keys(fill).length)
          await tx.update(customers).set(fill).where(eq(customers.id, existing.id));
        if (newAddress) {
          await tx.insert(properties).values({
            customerId: existing.id,
            ...newAddress,
            county: guessCountyFromZip(newAddress.zip),
          });
        }
      }
      // Keep the in-memory index in step so later rows of the same file match.
      if (fill.externalRef) {
        existing.externalRef = fill.externalRef;
        index.byRef.set(fill.externalRef, existing);
      }
      if (fill.phone) {
        existing.phone = fill.phone;
        if (!index.byPhone.has(fill.phone)) index.byPhone.set(fill.phone, existing);
      }
      if (fill.email) {
        existing.email = fill.email;
        if (!index.byEmail.has(fill.email)) index.byEmail.set(fill.email, existing);
      }
      if (newAddress) index.addAddress(existing, parsed.displayName, addressKey(newAddress));

      const action: CustomerImportAction = changed ? 'update' : 'skip';
      summary[action]++;
      rows.push({ ...base, action, customerId: existing.id });
      continue;
    }

    // New customer.
    if (parsed.phone && index.byPhone.has(parsed.phone)) {
      parsed.warnings.push('Another customer has the same phone (different Housecall Pro id)');
    }
    let id: string | null = null;
    if (!input.dryRun) {
      const [created] = await tx
        .insert(customers)
        .values({
          type: parsed.type,
          displayName: parsed.displayName,
          firstName: parsed.firstName,
          lastName: parsed.lastName,
          companyName: parsed.companyName,
          phone: parsed.phone,
          email: parsed.email,
          language: parsed.language,
          smsConsent: parsed.smsConsent,
          smsConsentAt: parsed.smsConsent ? now : null,
          smsConsentSource: parsed.smsConsent ? 'import' : null,
          internalNotes: parsed.notes,
          externalRef: parsed.externalRef,
          createdById: staffId,
        })
        .returning({ id: customers.id });
      id = created!.id;
      if (parsed.address) {
        await tx.insert(properties).values({
          customerId: id,
          ...parsed.address,
          county: guessCountyFromZip(parsed.address.zip),
          isBilling: true,
        });
      }
    }
    if (parsed.smsConsent) consentImported++;
    index.add(
      {
        id,
        key: id ?? `line:${parsed.line}`,
        externalRef: parsed.externalRef,
        phone: parsed.phone,
        email: parsed.email,
        addresses: new Set(parsed.address ? [addressKey(parsed.address)] : []),
      },
      parsed.displayName,
    );
    summary.create++;
    rows.push({ ...base, action: 'create', customerId: id });
  }

  if (!input.dryRun) {
    await audit(tx, request, {
      action: 'customer.imported',
      entityType: 'customer',
      metadata: {
        source: 'csv',
        rows: dataRecords.length,
        ...summary,
        smsConsentImported: consentImported,
      },
    });
  }

  return {
    dryRun: input.dryRun,
    totalRows: dataRecords.length,
    summary,
    columns: map.names,
    ignoredColumns: map.ignored,
    rows,
  };
}
