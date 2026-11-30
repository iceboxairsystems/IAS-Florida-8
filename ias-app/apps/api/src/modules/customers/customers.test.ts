import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  CustomerCreateResultDto,
  CustomerDetailDto,
  CustomerListItemDto,
  Page,
} from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { auditLog, customerContacts, customers, portalUsers, sessions } from '../../db/schema';
import { insertEquipment, insertInvoice, insertJob, insertMembership } from './test-fixtures';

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

const api = (
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  actor?: TestActor,
  payload?: unknown,
) =>
  t.app.inject({
    method,
    url: `/api/v1/team${url}`,
    ...(actor ? { headers: actor.headers } : {}),
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });

const residential = {
  type: 'residential',
  firstName: 'Maria',
  lastName: 'Gonzalez',
  phone: '(305) 555-0101',
  email: '  Maria.Gonzalez@Example.com ',
  language: 'es',
};

async function createCustomer(
  body: Record<string, unknown> = residential,
): Promise<CustomerCreateResultDto> {
  const res = await api('POST', '/customers', dispatcher, body);
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

describe('POST /team/customers', () => {
  it('creates a residential customer with a first property and contacts in one go', async () => {
    const { customer, possibleDuplicates } = await createCustomer({
      ...residential,
      smsConsent: true,
      smsConsentSource: 'in_person',
      internalNotes: 'Dog in the yard',
      property: {
        line1: '100 Ocean Dr',
        city: 'Miami Beach',
        zip: '33139',
        accessNotes: 'Gate 1234',
        isBilling: true,
      },
      contacts: [
        {
          name: 'Jose Gonzalez',
          role: 'Spouse',
          phone: '786-555-0102',
          canApprove: true,
          isPrimary: true,
        },
        { name: 'Ana Gonzalez', isPrimary: true },
      ],
    });
    expect(possibleDuplicates).toEqual([]);
    expect(customer.displayName).toBe('Maria Gonzalez');
    expect(customer.phone).toBe('+13055550101');
    expect(customer.email).toBe('maria.gonzalez@example.com');
    expect(customer.language).toBe('es');
    expect(customer.smsConsent).toBe(true);
    expect(customer.smsConsentSource).toBe('in_person');
    expect(customer.smsConsentAt).toBeTruthy();
    expect(customer.internalNotes).toBe('Dog in the yard');
    expect(customer.properties).toHaveLength(1);
    expect(customer.properties[0]).toMatchObject({
      line1: '100 Ocean Dr',
      state: 'FL',
      county: 'miami_dade',
      accessNotes: 'Gate 1234',
      isBilling: true,
      equipment: [],
    });
    expect(customer.contacts.map((c) => [c.name, c.isPrimary])).toEqual([
      ['Jose Gonzalez', true],
      ['Ana Gonzalez', false],
    ]);
    expect(customer.contacts[0]!.phone).toBe('+17865550102');
    expect(customer.counts).toMatchObject({ properties: 1, equipment: 0, jobs: 0, invoices: 0 });
    expect(customer.openBalanceCents).toBe(0);

    const entries = await t.db.select().from(auditLog).where(eq(auditLog.entityId, customer.id));
    expect(entries.map((e) => e.action).sort()).toEqual([
      'customer.created',
      'customer.sms_consent_changed',
    ]);
    const consent = entries.find((e) => e.action === 'customer.sms_consent_changed')!;
    expect(consent.metadata).toMatchObject({
      consent: true,
      source: 'in_person',
      phone: '+13055550101',
    });
    expect(consent.actorId).toBe(dispatcher.id);
  });

  it('creates a commercial customer named after the company and guesses Broward from the ZIP', async () => {
    const { customer } = await createCustomer({
      type: 'commercial',
      companyName: 'Las Olas Offices LLC',
      firstName: 'Pedro',
      lastName: 'Ruiz',
      property: {
        label: 'HQ',
        line1: '200 E Las Olas Blvd',
        city: 'Fort Lauderdale',
        zip: '33301',
      },
    });
    expect(customer.type).toBe('commercial');
    expect(customer.displayName).toBe('Las Olas Offices LLC');
    expect(customer.properties[0]!.county).toBe('broward');
  });

  it('warns about possible duplicates by phone or email but still creates the customer', async () => {
    const first = await createCustomer();
    const { customer, possibleDuplicates } = await createCustomer({
      type: 'residential',
      firstName: 'M.',
      lastName: 'Gonzalez',
      phone: '305.555.0101',
      email: 'maria.gonzalez@example.com',
    });
    expect(customer.id).not.toBe(first.customer.id);
    expect(possibleDuplicates).toHaveLength(1);
    expect(possibleDuplicates[0]).toMatchObject({
      id: first.customer.id,
      matchedOn: ['phone', 'email'],
    });
  });

  it('rejects invalid input with field errors', async () => {
    const res = await api('POST', '/customers', dispatcher, {
      type: 'commercial',
      phone: '555-1234',
      email: 'nope',
    });
    expect(res.statusCode).toBe(400);
    const { error } = res.json();
    expect(error.code).toBe('validation_failed');
    expect(Object.keys(error.fields)).toEqual(expect.arrayContaining(['phone', 'email']));

    const noCompany = await api('POST', '/customers', dispatcher, {
      type: 'commercial',
      firstName: 'Pedro',
    });
    expect(noCompany.json().error.fields.companyName).toBeTruthy();

    const noName = await api('POST', '/customers', dispatcher, { type: 'residential' });
    expect(noName.json().error.fields.firstName).toBeTruthy();

    const consentWithoutPhone = await api('POST', '/customers', dispatcher, {
      ...residential,
      phone: '',
      smsConsent: true,
    });
    expect(consentWithoutPhone.json().error.fields.phone).toBeTruthy();
  });

  it('requires a signed-in staff member with customers.write', async () => {
    expect((await api('POST', '/customers', undefined, residential)).statusCode).toBe(401);
    expect((await api('POST', '/customers', technician, residential)).statusCode).toBe(403);
    const portal = await t.portalUser((await t.customer()).id);
    expect((await api('POST', '/customers', portal, residential)).statusCode).toBe(401);
  });
});

describe('GET /team/customers', () => {
  it('lists active customers ordered by name with the primary address and membership badge', async () => {
    const zoe = await createCustomer({ type: 'residential', firstName: 'Zoe', lastName: 'Adams' });
    await createCustomer({
      type: 'residential',
      firstName: 'Alan',
      lastName: 'Brown',
      property: { line1: '1 Brickell Ave', city: 'Miami', zip: '33131' },
    });
    await insertMembership(t.db, zoe.customer.id);
    const res = await api('GET', '/customers', dispatcher);
    expect(res.statusCode).toBe(200);
    const page: Page<CustomerListItemDto> = res.json();
    expect(page.items.map((c) => c.displayName)).toEqual(['Alan Brown', 'Zoe Adams']);
    expect(page.items[0]!.primaryAddress).toMatchObject({ line1: '1 Brickell Ave', zip: '33131' });
    expect(page.items[0]!.propertyCount).toBe(1);
    expect(page.items[1]!.membership).toEqual({ plan: 'deep_freeze', status: 'active' });
    expect(page.nextCursor).toBeNull();
    expect(JSON.stringify(page)).not.toContain('internalNotes');
  });

  it('searches by name, company, phone digits, email, address and contact', async () => {
    await createCustomer({
      ...residential,
      property: { line1: '742 Coral Way', city: 'Coral Gables', zip: '33134' },
      contacts: [{ name: 'Property Manager Pat' }],
    });
    await createCustomer({
      type: 'commercial',
      companyName: 'Brickell Tower Condo',
      phone: '954-555-0199',
    });
    const search = async (q: string) =>
      (
        (
          await api('GET', `/customers?q=${encodeURIComponent(q)}`, dispatcher)
        ).json() as Page<CustomerListItemDto>
      ).items.map((c) => c.displayName);
    expect(await search('gonz')).toEqual(['Maria Gonzalez']);
    expect(await search('tower')).toEqual(['Brickell Tower Condo']);
    expect(await search('(954) 555-01')).toEqual(['Brickell Tower Condo']);
    expect(await search('MARIA.GONZALEZ@')).toEqual(['Maria Gonzalez']);
    expect(await search('coral way')).toEqual(['Maria Gonzalez']);
    expect(await search('33134')).toEqual(['Maria Gonzalez']);
    expect(await search('manager pat')).toEqual(['Maria Gonzalez']);
    // LIKE wildcards are matched literally.
    expect(await search('%')).toEqual([]);
    expect(await search('_')).toEqual([]);
  });

  it('filters by type, status and membership', async () => {
    const home = await createCustomer();
    const business = await createCustomer({ type: 'commercial', companyName: 'Acme Corp' });
    const archived = await createCustomer({
      type: 'residential',
      firstName: 'Old',
      lastName: 'Client',
    });
    await api('POST', `/customers/${archived.customer.id}/archive`, dispatcher);
    await insertMembership(t.db, home.customer.id);
    await insertMembership(t.db, business.customer.id, { plan: 'glacier', status: 'canceled' });

    const names = async (qs: string) =>
      (
        (await api('GET', `/customers?${qs}`, dispatcher)).json() as Page<CustomerListItemDto>
      ).items.map((c) => c.displayName);
    expect(await names('type=commercial')).toEqual(['Acme Corp']);
    expect(await names('status=archived')).toEqual(['Old Client']);
    expect(await names('status=all')).toEqual(['Acme Corp', 'Maria Gonzalez', 'Old Client']);
    expect(await names('hasMembership=true')).toEqual(['Maria Gonzalez']);
    expect(await names('hasMembership=false')).toEqual(['Acme Corp']);

    const bad = await api('GET', '/customers?type=villa&limit=500', dispatcher);
    expect(bad.statusCode).toBe(400);
    expect(Object.keys(bad.json().error.fields)).toEqual(expect.arrayContaining(['type', 'limit']));
  });

  it('paginates with a cursor without skipping or repeating', async () => {
    for (const name of ['Echo', 'alpha', 'Delta', 'charlie', 'Bravo']) {
      await createCustomer({ type: 'residential', firstName: name });
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const qs: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const page = (
        await api('GET', `/customers?limit=2${qs}`, dispatcher)
      ).json() as Page<CustomerListItemDto>;
      seen.push(...page.items.map((c) => c.displayName));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(['alpha', 'Bravo', 'charlie', 'Delta', 'Echo']);

    const tampered = await api('GET', '/customers?cursor=not-a-cursor', dispatcher);
    expect(tampered.statusCode).toBe(400);
  });

  it('is not available to technicians or anonymous callers', async () => {
    expect((await api('GET', '/customers')).statusCode).toBe(401);
    expect((await api('GET', '/customers', technician)).statusCode).toBe(403);
    expect((await api('GET', '/customers', owner)).statusCode).toBe(200);
  });
});

describe('GET /team/customers/duplicates', () => {
  it('finds customers with the same phone or email', async () => {
    const { customer } = await createCustomer();
    const res = await api('GET', '/customers/duplicates?phone=3055550101', dispatcher);
    expect(res.statusCode).toBe(200);
    expect(res.json().items).toEqual([
      expect.objectContaining({ id: customer.id, matchedOn: ['phone'] }),
    ]);
    const excluded = await api(
      'GET',
      `/customers/duplicates?email=maria.gonzalez@example.com&excludeId=${customer.id}`,
      dispatcher,
    );
    expect(excluded.json().items).toEqual([]);
    expect((await api('GET', '/customers/duplicates', dispatcher)).statusCode).toBe(400);
    expect(
      (await api('GET', '/customers/duplicates?phone=3055550101', technician)).statusCode,
    ).toBe(403);
  });
});

describe('GET /team/customers/:id', () => {
  it('returns contacts, properties with equipment, portal users, counts, balance and memberships', async () => {
    const { customer } = await createCustomer({
      ...residential,
      property: { line1: '100 Ocean Dr', city: 'Miami Beach', zip: '33139' },
    });
    const propertyId = customer.properties[0]!.id;
    await insertEquipment(t.db, propertyId, { serial: 'SN-1' });
    await insertJob(t.db, customer.id, propertyId);
    await insertJob(t.db, customer.id, propertyId, { status: 'scheduled', completedAt: null });
    await insertInvoice(t.db, customer.id, {
      totalCents: 30000,
      amountPaidCents: 5000,
      status: 'partially_paid',
    });
    await insertInvoice(t.db, customer.id, {
      totalCents: 10000,
      amountPaidCents: 10000,
      status: 'paid',
    });
    await insertMembership(t.db, customer.id);
    await t.portalUser(customer.id, { name: 'Maria App' });

    const res = await api('GET', `/customers/${customer.id}`, dispatcher);
    expect(res.statusCode).toBe(200);
    const detail: CustomerDetailDto = res.json();
    expect(detail.properties[0]!.equipment).toEqual([
      expect.objectContaining({ serial: 'SN-1', type: 'split_system' }),
    ]);
    expect(detail.portalUsers).toEqual([
      expect.objectContaining({ name: 'Maria App', status: 'active' }),
    ]);
    expect(detail.counts).toEqual({
      properties: 1,
      equipment: 1,
      jobs: 2,
      openJobs: 1,
      estimates: 0,
      openEstimates: 0,
      invoices: 2,
      unpaidInvoices: 1,
      openRequests: 0,
    });
    expect(detail.openBalanceCents).toBe(25000);
    expect(detail.memberships).toEqual([
      expect.objectContaining({ plan: 'deep_freeze', status: 'active' }),
    ]);
    // Costs never appear on customer screens.
    expect(res.body).not.toContain('costCents');
  });

  it('returns 404 for an unknown customer and 400 for a malformed id', async () => {
    expect(
      (await api('GET', '/customers/00000000-0000-4000-8000-000000000000', dispatcher)).statusCode,
    ).toBe(404);
    expect((await api('GET', '/customers/123', dispatcher)).statusCode).toBe(400);
    expect(
      (await api('GET', '/customers/00000000-0000-4000-8000-000000000000', technician)).statusCode,
    ).toBe(403);
  });
});

describe('PATCH /team/customers/:id', () => {
  it('updates fields and recomputes the display name', async () => {
    const { customer } = await createCustomer();
    const res = await api('PATCH', `/customers/${customer.id}`, dispatcher, {
      lastName: 'Gonzalez-Perez',
      email: '',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ displayName: 'Maria Gonzalez-Perez', email: null });

    const toBusiness = await api('PATCH', `/customers/${customer.id}`, dispatcher, {
      type: 'commercial',
    });
    expect(toBusiness.statusCode).toBe(400);
    expect(toBusiness.json().error.fields.companyName).toBeTruthy();

    const business = await api('PATCH', `/customers/${customer.id}`, dispatcher, {
      type: 'commercial',
      companyName: 'Gonzalez Rentals',
    });
    expect(business.json()).toMatchObject({ type: 'commercial', displayName: 'Gonzalez Rentals' });
  });

  it('records SMS consent changes with source and time in the audit log', async () => {
    const { customer } = await createCustomer();
    const granted = await api('PATCH', `/customers/${customer.id}`, dispatcher, {
      smsConsent: true,
      smsConsentSource: 'office_phone',
    });
    expect(granted.json()).toMatchObject({ smsConsent: true, smsConsentSource: 'office_phone' });

    // A new phone number clears consent unless it is confirmed in the same request.
    const newPhone = await api('PATCH', `/customers/${customer.id}`, dispatcher, {
      phone: '305-555-0177',
    });
    expect(newPhone.json()).toMatchObject({
      phone: '+13055550177',
      smsConsent: false,
      smsConsentSource: null,
    });

    const confirmed = await api('PATCH', `/customers/${customer.id}`, dispatcher, {
      phone: '305-555-0178',
      smsConsent: true,
      smsConsentSource: 'written',
    });
    expect(confirmed.json()).toMatchObject({
      phone: '+13055550178',
      smsConsent: true,
      smsConsentSource: 'written',
    });

    const entries = await t.db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityId, customer.id),
          eq(auditLog.action, 'customer.sms_consent_changed'),
        ),
      )
      .orderBy(auditLog.id);
    expect(entries.map((e) => e.metadata)).toEqual([
      expect.objectContaining({ consent: true, source: 'office_phone', phone: '+13055550101' }),
      expect.objectContaining({
        consent: false,
        source: null,
        reason: 'phone_changed',
        phone: '+13055550177',
      }),
      expect.objectContaining({ consent: true, source: 'written', phone: '+13055550178' }),
    ]);
    for (const e of entries) expect(typeof e.metadata.at).toBe('string');
  });

  it('validates input and permissions', async () => {
    const { customer } = await createCustomer();
    expect((await api('PATCH', `/customers/${customer.id}`, dispatcher, {})).statusCode).toBe(400);
    expect(
      (await api('PATCH', `/customers/${customer.id}`, dispatcher, { language: 'fr' })).statusCode,
    ).toBe(400);
    const noPhone = await api('PATCH', `/customers/${customer.id}`, dispatcher, {
      phone: null,
      smsConsent: true,
    });
    expect(noPhone.statusCode).toBe(400);
    expect(
      (await api('PATCH', `/customers/${customer.id}`, technician, { language: 'en' })).statusCode,
    ).toBe(403);
    expect(
      (await api('PATCH', `/customers/${customer.id}`, undefined, { language: 'en' })).statusCode,
    ).toBe(401);
    expect(
      (
        await api('PATCH', '/customers/00000000-0000-4000-8000-000000000000', dispatcher, {
          language: 'en',
        })
      ).statusCode,
    ).toBe(404);
  });
});

describe('archive, restore and delete', () => {
  it('archives and restores a customer', async () => {
    const { customer } = await createCustomer();
    const archived = await api('POST', `/customers/${customer.id}/archive`, dispatcher);
    expect(archived.json().status).toBe('archived');
    const restored = await api('POST', `/customers/${customer.id}/restore`, dispatcher);
    expect(restored.json().status).toBe('active');
    const actions = (
      await t.db.select().from(auditLog).where(eq(auditLog.entityId, customer.id))
    ).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['customer.archived', 'customer.restored']));
    expect((await api('POST', `/customers/${customer.id}/archive`, technician)).statusCode).toBe(
      403,
    );
    expect((await api('POST', `/customers/${customer.id}/archive`)).statusCode).toBe(401);
    expect(
      (await api('POST', '/customers/00000000-0000-4000-8000-000000000000/archive', dispatcher))
        .statusCode,
    ).toBe(404);
  });

  it('lets only the owner delete a customer without history, disabling its app accounts', async () => {
    const { customer } = await createCustomer();
    const portal = await t.portalUser(customer.id);
    expect((await api('DELETE', `/customers/${customer.id}`, dispatcher)).statusCode).toBe(403);
    expect((await api('DELETE', `/customers/${customer.id}`)).statusCode).toBe(401);
    const res = await api('DELETE', `/customers/${customer.id}`, owner);
    expect(res.statusCode).toBe(204);
    expect(await t.db.select().from(customers).where(eq(customers.id, customer.id))).toEqual([]);
    const [user] = await t.db.select().from(portalUsers).where(eq(portalUsers.id, portal.id));
    expect(user).toMatchObject({ status: 'disabled', customerId: null });
    const [session] = await t.db.select().from(sessions).where(eq(sessions.subjectId, portal.id));
    expect(session!.revokedAt).toBeTruthy();
    expect((await api('DELETE', `/customers/${customer.id}`, owner)).statusCode).toBe(404);
  });

  it('refuses to delete a customer with jobs or invoices', async () => {
    const { id, propertyId } = await t.customer();
    await insertJob(t.db, id, propertyId);
    const res = await api('DELETE', `/customers/${id}`, owner);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/Archive it instead/);

    const other = await t.customer();
    await insertInvoice(t.db, other.id);
    expect((await api('DELETE', `/customers/${other.id}`, owner)).statusCode).toBe(409);
  });
});

describe('contacts', () => {
  it('creates, lists, updates and deletes contacts, keeping one primary', async () => {
    const { customer } = await createCustomer();
    const a = await api('POST', `/customers/${customer.id}/contacts`, dispatcher, {
      name: 'Jose',
      phone: '786 555 0110',
      isPrimary: true,
      canApprove: true,
    });
    expect(a.statusCode).toBe(201);
    expect(a.json()).toMatchObject({
      name: 'Jose',
      phone: '+17865550110',
      isPrimary: true,
      canApprove: true,
    });
    const b = await api('POST', `/customers/${customer.id}/contacts`, dispatcher, {
      name: 'Ana',
      email: 'ANA@example.com',
      language: 'es',
      isPrimary: true,
    });
    expect(b.json()).toMatchObject({ email: 'ana@example.com', isPrimary: true });

    const list = await api('GET', `/customers/${customer.id}/contacts`, dispatcher);
    expect(
      list.json().items.map((c: { name: string; isPrimary: boolean }) => [c.name, c.isPrimary]),
    ).toEqual([
      ['Ana', true],
      ['Jose', false],
    ]);

    const updated = await api(
      'PATCH',
      `/customers/${customer.id}/contacts/${a.json().id}`,
      dispatcher,
      {
        smsConsent: true,
        smsConsentSource: 'technician_device',
        role: 'Tenant',
      },
    );
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      role: 'Tenant',
      smsConsent: true,
      smsConsentSource: 'technician_device',
    });
    const consentAudit = await t.db
      .select()
      .from(auditLog)
      .where(
        and(eq(auditLog.entityId, a.json().id), eq(auditLog.action, 'contact.sms_consent_changed')),
      );
    expect(consentAudit[0]!.metadata).toMatchObject({
      consent: true,
      source: 'technician_device',
      customerId: customer.id,
    });

    const del = await api(
      'DELETE',
      `/customers/${customer.id}/contacts/${b.json().id}`,
      dispatcher,
    );
    expect(del.statusCode).toBe(204);
    expect(
      await t.db
        .select()
        .from(customerContacts)
        .where(eq(customerContacts.customerId, customer.id)),
    ).toHaveLength(1);
  });

  it('validates contacts and scopes them to their customer', async () => {
    const { customer } = await createCustomer();
    const other = await t.customer();
    const noName = await api('POST', `/customers/${customer.id}/contacts`, dispatcher, {
      name: ' ',
    });
    expect(noName.statusCode).toBe(400);
    const noPhone = await api('POST', `/customers/${customer.id}/contacts`, dispatcher, {
      name: 'X',
      smsConsent: true,
    });
    expect(noPhone.json().error.fields.phone).toBeTruthy();

    const contact = (
      await api('POST', `/customers/${customer.id}/contacts`, dispatcher, { name: 'Jose' })
    ).json();
    expect(
      (
        await api('PATCH', `/customers/${other.id}/contacts/${contact.id}`, dispatcher, {
          name: 'Y',
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await api('DELETE', `/customers/${other.id}/contacts/${contact.id}`, dispatcher)).statusCode,
    ).toBe(404);
    expect(
      (
        await api('POST', '/customers/00000000-0000-4000-8000-000000000000/contacts', dispatcher, {
          name: 'Z',
        })
      ).statusCode,
    ).toBe(404);
    expect((await api('GET', `/customers/${customer.id}/contacts`, technician)).statusCode).toBe(
      403,
    );
    expect(
      (await api('POST', `/customers/${customer.id}/contacts`, technician, { name: 'Z' }))
        .statusCode,
    ).toBe(403);
    expect((await api('GET', `/customers/${customer.id}/contacts`)).statusCode).toBe(401);
  });
});
