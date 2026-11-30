import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  PortalEquipmentDetailDto,
  PortalHomeDto,
  PortalMeDto,
  PortalPropertyDto,
} from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { auditLog, customerContacts, customers, portalUsers, properties } from '../../db/schema';
import {
  insertAttachment,
  insertEquipment,
  insertEstimate,
  insertFinding,
  insertInvoice,
  insertJob,
  insertMembership,
  insertServiceRequest,
} from './test-fixtures';

let t: TestContext;
let customer: { id: string; propertyId: string };
let other: { id: string; propertyId: string };
let me: TestActor;
let stranger: TestActor;

beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => {
  await t.reset();
  customer = await t.customer({
    displayName: 'Maria Gonzalez',
    firstName: 'Maria',
    lastName: 'Gonzalez',
    phone: '+13055550101',
    internalNotes: 'INTERNAL: slow payer',
  });
  await t.db
    .update(properties)
    .set({ accessNotes: 'SECRET gate code 9999' })
    .where(eq(properties.id, customer.propertyId));
  other = await t.customer({ displayName: 'Someone Else' });
  me = await t.portalUser(customer.id, { name: 'Maria', phone: '+13055550101' });
  stranger = await t.portalUser(other.id, { name: 'Other' });
});
afterAll(async () => t.close());

const api = (method: 'GET' | 'POST' | 'PATCH', url: string, actor?: TestActor, payload?: unknown) =>
  t.app.inject({
    method,
    url: `/api/v1/portal${url}`,
    ...(actor ? { headers: actor.headers } : {}),
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });

const NO_INTERNALS =
  /internalNotes|accessNotes|SECRET|INTERNAL|costCents|storageKey|stripeCustomerId|externalRef/;

describe('GET /portal/me', () => {
  it('returns the person and their customer profile without internal fields', async () => {
    const res = await api('GET', '/me', me);
    expect(res.statusCode).toBe(200);
    const body: PortalMeDto = res.json();
    expect(body.user).toMatchObject({
      id: me.id,
      name: 'Maria',
      phone: '+13055550101',
      canApprove: true,
    });
    expect(body.customer).toMatchObject({
      id: customer.id,
      displayName: 'Maria Gonzalez',
      type: 'residential',
    });
    expect(res.body).not.toMatch(NO_INTERNALS);
  });

  it('rejects anonymous callers, staff, and people waiting for approval', async () => {
    expect((await api('GET', '/me')).statusCode).toBe(401);
    const owner = await t.staff('owner');
    expect((await api('GET', '/me', owner)).statusCode).toBe(401);
    const pending = await t.portalUser(null);
    const res = await api('GET', '/me', pending);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.message).toMatch(/approval/);
  });
});

describe('PATCH /portal/me', () => {
  it('updates name and language', async () => {
    const res = await api('PATCH', '/me', me, { name: 'Maria G.', language: 'es' });
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ name: 'Maria G.', language: 'es' });
  });

  it('records SMS consent from the app and applies it to the same phone on the customer and contacts', async () => {
    const [contact] = await t.db
      .insert(customerContacts)
      .values({ customerId: customer.id, name: 'Maria (cell)', phone: '+13055550101' })
      .returning();
    const res = await api('PATCH', '/me', me, { smsConsent: true });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.smsConsent).toBe(true);
    expect(res.json().user.smsConsentAt).toBeTruthy();

    const [user] = await t.db.select().from(portalUsers).where(eq(portalUsers.id, me.id));
    expect(user).toMatchObject({ smsConsent: true, smsConsentSource: 'client_app' });
    const [c] = await t.db.select().from(customers).where(eq(customers.id, customer.id));
    expect(c).toMatchObject({ smsConsent: true, smsConsentSource: 'client_app' });
    const [ct] = await t.db
      .select()
      .from(customerContacts)
      .where(eq(customerContacts.id, contact!.id));
    expect(ct).toMatchObject({ smsConsent: true, smsConsentSource: 'client_app' });

    const revoked = await api('PATCH', '/me', me, { smsConsent: false });
    expect(revoked.json().user.smsConsent).toBe(false);
    const [c2] = await t.db.select().from(customers).where(eq(customers.id, customer.id));
    expect(c2!.smsConsent).toBe(false);

    const entries = await t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.actorId, me.id), eq(auditLog.actorType, 'customer')));
    const consentEntries = entries.filter((e) => e.action.endsWith('sms_consent_changed'));
    expect(consentEntries).toHaveLength(6);
    for (const e of consentEntries)
      expect(e.metadata).toMatchObject({ source: 'client_app', phone: '+13055550101' });

    // The other customer's record is untouched.
    const [o] = await t.db.select().from(customers).where(eq(customers.id, other.id));
    expect(o!.smsConsent).toBe(false);
  });

  it('validates input', async () => {
    expect((await api('PATCH', '/me', me, {})).statusCode).toBe(400);
    expect((await api('PATCH', '/me', me, { language: 'fr' })).statusCode).toBe(400);
    expect((await api('PATCH', '/me', me, { name: '' })).statusCode).toBe(400);
    const emailOnly = await t.portalUser(customer.id, { phone: null, email: 'x@example.com' });
    expect((await api('PATCH', '/me', emailOnly, { smsConsent: true })).statusCode).toBe(400);
    expect((await api('PATCH', '/me', undefined, { name: 'X' })).statusCode).toBe(401);
  });
});

describe('GET /portal/home', () => {
  it('summarizes the account', async () => {
    const soon = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    await insertJob(t.db, customer.id, customer.propertyId, {
      status: 'scheduled',
      completedAt: null,
      scheduledStart: soon,
      scheduledEnd: new Date(soon.getTime() + 2 * 60 * 60 * 1000),
      summary: 'Maintenance visit',
    });
    await insertJob(t.db, customer.id, customer.propertyId, {
      status: 'scheduled',
      completedAt: null,
      scheduledStart: new Date(Date.now() + 9 * 24 * 60 * 60 * 1000),
    });
    await insertEstimate(t.db, customer.id, customer.propertyId);
    await insertEstimate(t.db, customer.id, customer.propertyId, {
      status: 'sent',
      validUntil: new Date(Date.now() - 1000),
    });
    await insertInvoice(t.db, customer.id, {
      totalCents: 20000,
      amountPaidCents: 5000,
      status: 'partially_paid',
    });
    await insertInvoice(t.db, customer.id, { totalCents: 10000 });
    await insertInvoice(t.db, customer.id, {
      totalCents: 99999,
      status: 'paid',
      amountPaidCents: 99999,
    });
    await insertMembership(t.db, customer.id, { nextMaintenanceDue: '2027-01-15' });
    await insertServiceRequest(t.db, customer.id);
    // Another customer's data never counts.
    await insertInvoice(t.db, other.id, { totalCents: 77777 });
    await insertJob(t.db, other.id, other.propertyId, { status: 'en_route', completedAt: null });

    const res = await api('GET', '/home', me);
    expect(res.statusCode).toBe(200);
    const home: PortalHomeDto = res.json();
    expect(home).toMatchObject({
      propertiesCount: 1,
      openEstimatesCount: 1,
      unpaidInvoices: { count: 2, totalCents: 25000 },
      openRequestsCount: 1,
      membership: { plan: 'deep_freeze', status: 'active', nextMaintenanceDue: '2027-01-15' },
    });
    expect(home.nextVisit).toMatchObject({ summary: 'Maintenance visit', status: 'scheduled' });
    expect(home.nextVisit!.property.id).toBe(customer.propertyId);
    expect(res.body).not.toMatch(NO_INTERNALS);
  });

  it('works for a brand-new account and requires sign-in', async () => {
    const res = await api('GET', '/home', stranger);
    expect(res.json()).toMatchObject({
      nextVisit: null,
      membership: null,
      unpaidInvoices: { count: 0, totalCents: 0 },
    });
    expect((await api('GET', '/home')).statusCode).toBe(401);
  });
});

describe('portal properties', () => {
  it('lists only my active properties with equipment, without access notes or equipment notes', async () => {
    await insertEquipment(t.db, customer.propertyId, {
      name: 'Upstairs AC',
      notes: 'INTERNAL tech note',
    });
    await insertEquipment(t.db, other.propertyId, { name: 'Their AC' });
    await t.db
      .insert(properties)
      .values({
        customerId: customer.id,
        line1: 'Old house',
        city: 'Miami',
        zip: '33130',
        archivedAt: new Date(),
      });
    const res = await api('GET', '/properties', me);
    expect(res.statusCode).toBe(200);
    const items: PortalPropertyDto[] = res.json().items;
    expect(items.map((p) => p.id)).toEqual([customer.propertyId]);
    expect(items[0]!.equipment.map((e) => e.name)).toEqual(['Upstairs AC']);
    expect(res.body).not.toMatch(NO_INTERNALS);
    expect(res.body).not.toContain('Their AC');
  });

  it('lets the customer add an address to their own account', async () => {
    const res = await api('POST', '/properties', me, {
      label: 'Beach condo',
      line1: '1 Collins Ave',
      line2: 'PH 2',
      city: 'Miami Beach',
      zip: '33139',
      // Fields the client may not set are ignored.
      customerId: other.id,
      accessNotes: 'nope',
      isBilling: true,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      label: 'Beach condo',
      county: 'miami_dade',
      isBilling: false,
      equipment: [],
    });
    const [row] = await t.db.select().from(properties).where(eq(properties.id, res.json().id));
    expect(row).toMatchObject({ customerId: customer.id, accessNotes: null });

    expect(
      (await api('POST', '/properties', me, { line1: 'x', city: 'Miami', zip: 'abc' })).statusCode,
    ).toBe(400);
    expect(
      (await api('POST', '/properties', undefined, { line1: 'x', city: 'Miami', zip: '33139' }))
        .statusCode,
    ).toBe(401);
  });
});

describe('GET /portal/equipment/:id', () => {
  it('shows completed visits with visible findings and photos only', async () => {
    const ac = await insertEquipment(t.db, customer.propertyId, {
      name: 'Upstairs AC',
      notes: 'INTERNAL',
    });
    const done = await insertJob(t.db, customer.id, customer.propertyId, {
      workSummary: 'Cleaned coils',
      completedAt: new Date('2026-06-01T15:00:00Z'),
    });
    const ongoing = await insertJob(t.db, customer.id, customer.propertyId, {
      status: 'in_progress',
      completedAt: null,
    });
    const visible = await insertFinding(t.db, done.id, { equipmentId: ac.id, notes: 'Coil dirty' });
    await insertFinding(t.db, done.id, {
      equipmentId: ac.id,
      visibleToCustomer: false,
      notes: 'INTERNAL hidden finding',
    });
    await insertFinding(t.db, ongoing.id, { equipmentId: ac.id, notes: 'INTERNAL not finished' });
    const photo = await insertAttachment(t.db, {
      ownerType: 'finding',
      ownerId: visible.id,
      customerId: customer.id,
      jobId: done.id,
      caption: 'Dirty coil',
    });
    const nameplate = await insertAttachment(t.db, {
      ownerType: 'equipment',
      ownerId: ac.id,
      customerId: customer.id,
      equipmentId: ac.id,
    });
    await insertAttachment(t.db, {
      ownerType: 'equipment',
      ownerId: ac.id,
      customerId: customer.id,
      equipmentId: ac.id,
      visibleToCustomer: false,
      caption: 'INTERNAL',
    });
    await insertAttachment(t.db, {
      ownerType: 'job',
      ownerId: ongoing.id,
      customerId: customer.id,
      jobId: ongoing.id,
      equipmentId: ac.id,
      caption: 'INTERNAL in progress',
    });

    const res = await api('GET', `/equipment/${ac.id}`, me);
    expect(res.statusCode).toBe(200);
    const detail: PortalEquipmentDetailDto = res.json();
    expect(detail.equipment.name).toBe('Upstairs AC');
    expect(detail.property.id).toBe(customer.propertyId);
    expect(detail.visits).toHaveLength(1);
    expect(detail.visits[0]).toMatchObject({
      jobId: done.id,
      workSummary: 'Cleaned coils',
      attachmentIds: [photo.id],
    });
    expect(detail.visits[0]!.findings.map((f) => f.id)).toEqual([visible.id]);
    expect(detail.attachments.map((a) => a.id).sort()).toEqual([photo.id, nameplate.id].sort());
    expect(detail.attachments.find((a) => a.id === photo.id)!.filePath).toBe(
      `/portal/attachments/${photo.id}/file`,
    );
    expect(res.body).not.toMatch(NO_INTERNALS);
  });

  it("returns 404 for another customer's equipment and validates the id", async () => {
    const theirs = await insertEquipment(t.db, other.propertyId);
    expect((await api('GET', `/equipment/${theirs.id}`, me)).statusCode).toBe(404);
    expect((await api('GET', `/equipment/${theirs.id}`, stranger)).statusCode).toBe(200);
    expect((await api('GET', '/equipment/not-a-uuid', me)).statusCode).toBe(400);
    expect((await api('GET', `/equipment/${theirs.id}`)).statusCode).toBe(401);
  });
});
