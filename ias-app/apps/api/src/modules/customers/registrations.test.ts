import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Page, RegistrationApproveResultDto, RegistrationDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { auditLog, customerContacts, customers, notifications as notificationRows, portalUsers, sessions } from '../../db/schema';
import * as notifications from '../notifications/service';

let t: TestContext;
let owner: TestActor;
let dispatcher: TestActor;
let technician: TestActor;

beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => {
  await t.reset();
  vi.restoreAllMocks();
  owner = await t.staff('owner');
  dispatcher = await t.staff('dispatcher');
  technician = await t.staff('technician');
});
afterAll(async () => t.close());

const api = (method: 'GET' | 'POST' | 'PATCH', url: string, actor?: TestActor, payload?: unknown) =>
  t.app.inject({
    method,
    url: `/api/v1/team${url}`,
    ...(actor ? { headers: actor.headers } : {}),
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });

async function pendingSignup(overrides: Partial<typeof portalUsers.$inferInsert> = {}) {
  return t.portalUser(null, {
    name: 'Carlos Mendez',
    phone: '+13055550142',
    email: 'carlos@example.com',
    language: 'es',
    signupDetails: '742 Coral Way, Miami',
    smsConsent: true,
    smsConsentAt: new Date(),
    ...overrides,
  });
}

describe('GET /team/registrations', () => {
  it('lists pending sign-ups oldest first with suggested customer matches', async () => {
    const byPhone = await t.customer({
      displayName: 'C. Mendez',
      phone: '+13055550142',
      email: 'other@example.com',
    });
    const byName = await t.customer({
      displayName: 'Carlos Mendez',
      phone: '+13055550999',
      email: null,
    });
    const byContact = await t.customer({
      displayName: 'Mendez Rentals',
      type: 'commercial',
      phone: null,
      email: null,
    });
    await t.db
      .insert(customerContacts)
      .values({ customerId: byContact.id, name: 'Manager', email: 'carlos@example.com' });
    await t.customer({
      displayName: 'Unrelated Person',
      phone: '+13055550000',
      email: 'nobody@example.com',
    });
    const first = await pendingSignup();
    const second = await pendingSignup({
      name: 'Zed',
      phone: '+13055550143',
      email: null,
      signupDetails: null,
    });
    await t.portalUser(byPhone.id); // already active: not listed

    const res = await api('GET', '/registrations', dispatcher);
    expect(res.statusCode).toBe(200);
    const page: Page<RegistrationDto> = res.json();
    expect(page.items.map((r) => r.id)).toEqual([first.id, second.id]);
    const matches = page.items[0]!.suggestedMatches;
    // The phone is this sign-up's sign-in contact; the email next to it was never verified by anyone,
    // so "Mendez Rentals" (matched only through that email) is not suggested.
    expect(matches.map((m) => [m.customerId, m.matchedOn, m.verified])).toEqual(
      expect.arrayContaining([
        [byPhone.id, ['phone'], false],
        [byName.id, ['name'], false],
      ]),
    );
    expect(matches.map((m) => m.customerId)).not.toContain(byContact.id);
    expect(matches).toHaveLength(2);
    expect(matches[0]!.primaryAddress).toMatch(/Ocean Dr, Miami, FL 33139/);
    expect(page.items[0]).toMatchObject({ verifiedChannel: null, verifiedAt: null });
    expect(page.items[1]!.suggestedMatches).toEqual([]);

    // Once the person signs in with that phone, the phone match counts as verified.
    await t.db.update(portalUsers).set({ lastLoginAt: new Date() }).where(eq(portalUsers.id, first.id));
    const verifiedPage: Page<RegistrationDto> = (await api('GET', '/registrations', dispatcher)).json();
    const verifiedItem = verifiedPage.items.find((r) => r.id === first.id)!;
    expect(verifiedItem.verifiedChannel).toBe('phone');
    expect(verifiedItem.suggestedMatches.find((m) => m.customerId === byPhone.id)!.verified).toBe(true);
    expect(verifiedItem.suggestedMatches.find((m) => m.customerId === byName.id)!.verified).toBe(false);

    const paged = (
      await api('GET', '/registrations?limit=1', dispatcher)
    ).json() as Page<RegistrationDto>;
    expect(paged.items.map((r) => r.id)).toEqual([first.id]);
    const next = (
      await api(
        'GET',
        `/registrations?limit=1&cursor=${encodeURIComponent(paged.nextCursor!)}`,
        dispatcher,
      )
    ).json();
    expect(next.items.map((r: RegistrationDto) => r.id)).toEqual([second.id]);
    expect(next.nextCursor).toBeNull();
  });

  it('requires registrations.approve', async () => {
    expect((await api('GET', '/registrations')).statusCode).toBe(401);
    expect((await api('GET', '/registrations', technician)).statusCode).toBe(403);
    expect((await api('GET', '/registrations', owner)).statusCode).toBe(200);
    expect((await api('GET', '/registrations?limit=0', dispatcher)).statusCode).toBe(400);
  });
});

describe('POST /team/registrations/:id/approve', () => {
  it('links the person to an existing customer, activates them and notifies them', async () => {
    const notify = vi.spyOn(notifications, 'notify');
    const { id: customerId } = await t.customer({ displayName: 'Mendez Family' });
    const contact = (
      await t.db.insert(customerContacts).values({ customerId, name: 'Carlos' }).returning()
    )[0]!;
    const signup = await pendingSignup();
    const res = await api('POST', `/registrations/${signup.id}/approve`, dispatcher, {
      customerId,
      contactId: contact.id,
      canApprove: false,
    });
    expect(res.statusCode).toBe(200);
    const result: RegistrationApproveResultDto = res.json();
    expect(result).toMatchObject({ customerId, customerCreated: false });
    expect(result.portalUser).toMatchObject({
      status: 'active',
      customerId,
      contactId: contact.id,
      canApprove: false,
    });
    expect(result.portalUser.approvedAt).toBeTruthy();
    const [row] = await t.db.select().from(portalUsers).where(eq(portalUsers.id, signup.id));
    expect(row!.approvedById).toBe(dispatcher.id);
    expect(notify).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        key: 'registration_approved',
        portalUserId: signup.id,
        customerId,
        vars: { customerName: 'Carlos Mendez', link: t.config.PUBLIC_CLIENT_APP_URL },
      }),
    );
    const [entry] = await t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityId, signup.id), eq(auditLog.action, 'registration.approved')));
    expect(entry!.actorId).toBe(dispatcher.id);

    // The person can now use the client app.
    const me = await t.app.inject({
      method: 'GET',
      url: '/api/v1/portal/me',
      headers: signup.headers,
    });
    expect(me.statusCode).toBe(200);

    const again = await api('POST', `/registrations/${signup.id}/approve`, dispatcher, {
      customerId,
    });
    expect(again.statusCode).toBe(409);
  });

  it('creates the customer from the registration, carrying over phone, email and SMS consent', async () => {
    const signup = await pendingSignup();
    const res = await api('POST', `/registrations/${signup.id}/approve`, dispatcher, {
      createCustomer: {
        type: 'residential',
        firstName: 'Carlos',
        lastName: 'Mendez',
        language: 'es',
        property: { line1: '742 Coral Way', city: 'Miami', zip: '33145' },
      },
    });
    expect(res.statusCode).toBe(200);
    const result: RegistrationApproveResultDto = res.json();
    expect(result.customerCreated).toBe(true);
    const [customer] = await t.db
      .select()
      .from(customers)
      .where(eq(customers.id, result.customerId));
    expect(customer).toMatchObject({
      displayName: 'Carlos Mendez',
      phone: '+13055550142',
      email: 'carlos@example.com',
      smsConsent: true,
      smsConsentSource: 'client_app',
    });
    expect(result.portalUser.canApprove).toBe(true);
  });

  it('validates the request', async () => {
    const signup = await pendingSignup();
    const { id: customerId } = await t.customer();
    const neither = await api('POST', `/registrations/${signup.id}/approve`, dispatcher, {});
    expect(neither.statusCode).toBe(400);
    const both = await api('POST', `/registrations/${signup.id}/approve`, dispatcher, {
      customerId,
      createCustomer: { type: 'residential', firstName: 'A' },
    });
    expect(both.statusCode).toBe(400);
    const badCustomer = await api('POST', `/registrations/${signup.id}/approve`, dispatcher, {
      createCustomer: { type: 'commercial' },
    });
    expect(badCustomer.json().error.fields['createCustomer.companyName']).toBeTruthy();
    const missingCustomer = await api('POST', `/registrations/${signup.id}/approve`, dispatcher, {
      customerId: '00000000-0000-4000-8000-000000000000',
    });
    expect(missingCustomer.statusCode).toBe(404);
    const other = await t.customer();
    const [foreignContact] = await t.db
      .insert(customerContacts)
      .values({ customerId: other.id, name: 'X' })
      .returning();
    const wrongContact = await api('POST', `/registrations/${signup.id}/approve`, dispatcher, {
      customerId,
      contactId: foreignContact!.id,
    });
    expect(wrongContact.statusCode).toBe(404);
    // Nothing changed after the failed attempts.
    const [row] = await t.db.select().from(portalUsers).where(eq(portalUsers.id, signup.id));
    expect(row!.status).toBe('pending');
    expect(
      (
        await api(
          'POST',
          '/registrations/00000000-0000-4000-8000-000000000000/approve',
          dispatcher,
          { customerId },
        )
      ).statusCode,
    ).toBe(404);
  });

  it('requires registrations.approve', async () => {
    const signup = await pendingSignup();
    const { id: customerId } = await t.customer();
    expect(
      (await api('POST', `/registrations/${signup.id}/approve`, undefined, { customerId }))
        .statusCode,
    ).toBe(401);
    expect(
      (await api('POST', `/registrations/${signup.id}/approve`, technician, { customerId }))
        .statusCode,
    ).toBe(403);
    // A pending person can't approve themselves through the team API.
    expect(
      (await api('POST', `/registrations/${signup.id}/approve`, signup, { customerId })).statusCode,
    ).toBe(401);
  });
});

describe('POST /team/registrations/:id/reject', () => {
  it('rejects a sign-up with a reason, signs the person out and tells them once', async () => {
    const notify = vi.spyOn(notifications, 'notify');
    const signup = await pendingSignup();
    const res = await api('POST', `/registrations/${signup.id}/reject`, dispatcher, {
      reason: 'Not a customer',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('rejected');
    const [row] = await t.db.select().from(portalUsers).where(eq(portalUsers.id, signup.id));
    expect(row!.rejectedReason).toBe('Not a customer');
    const [session] = await t.db.select().from(sessions).where(eq(sessions.subjectId, signup.id));
    expect(session!.revokedAt).toBeTruthy();
    // The outcome goes to the sign-in contact, in the person's language, with the office's reason and phone.
    expect(notify).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        key: 'registration_rejected',
        portalUserId: signup.id,
        vars: { customerName: 'Carlos Mendez', reason: 'Not a customer' },
        dedupeKey: `registration_rejected:${signup.id}`,
      }),
    );
    const queued = await t.db
      .select({ channel: notificationRows.channel, status: notificationRows.status, body: notificationRows.body, language: notificationRows.language, destination: notificationRows.destination })
      .from(notificationRows)
      .where(eq(notificationRows.key, 'registration_rejected'));
    const sms = queued.find((n) => n.channel === 'sms');
    expect(sms).toMatchObject({ status: 'queued', language: 'es', destination: '+13055550142' });
    expect(sms!.body).toContain('no pudimos abrir tu cuenta en la app: Not a customer');
    expect(queued.find((n) => n.channel === 'email')).toMatchObject({ status: 'queued', destination: 'carlos@example.com' });
    expect(
      (await api('POST', `/registrations/${signup.id}/reject`, dispatcher, { reason: 'again' }))
        .statusCode,
    ).toBe(409);
    // Rejecting is final: no second message was queued by the refused repeat.
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('validates and checks permissions', async () => {
    const signup = await pendingSignup();
    expect(
      (await api('POST', `/registrations/${signup.id}/reject`, dispatcher, { reason: '' }))
        .statusCode,
    ).toBe(400);
    expect(
      (await api('POST', `/registrations/${signup.id}/reject`, technician, { reason: 'x' }))
        .statusCode,
    ).toBe(403);
    expect(
      (await api('POST', `/registrations/${signup.id}/reject`, undefined, { reason: 'x' }))
        .statusCode,
    ).toBe(401);
  });
});

describe('portal users of a customer', () => {
  it('lists accounts and lets the office change approval rights or disable an account', async () => {
    const { id: customerId } = await t.customer();
    const user = await t.portalUser(customerId, { name: 'Lucia' });
    const list = await api('GET', `/customers/${customerId}/portal-users`, dispatcher);
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toEqual([
      expect.objectContaining({ id: user.id, name: 'Lucia', canApprove: true }),
    ]);

    const noApprove = await api('PATCH', `/portal-users/${user.id}`, dispatcher, {
      canApprove: false,
    });
    expect(noApprove.json()).toMatchObject({ canApprove: false, status: 'active' });

    const disabled = await api('PATCH', `/portal-users/${user.id}`, dispatcher, {
      status: 'disabled',
    });
    expect(disabled.json().status).toBe('disabled');
    const [session] = await t.db.select().from(sessions).where(eq(sessions.subjectId, user.id));
    expect(session!.revokedAt).toBeTruthy();
    const me = await t.app.inject({
      method: 'GET',
      url: '/api/v1/portal/me',
      headers: user.headers,
    });
    expect(me.statusCode).toBe(401);

    const enabled = await api('PATCH', `/portal-users/${user.id}`, dispatcher, {
      status: 'active',
    });
    expect(enabled.json().status).toBe('active');
    const entries = await t.db.select().from(auditLog).where(eq(auditLog.entityId, user.id));
    expect(entries.filter((e) => e.action === 'portal_user.updated')).toHaveLength(3);
  });

  it('refuses pending accounts, validates and checks permissions', async () => {
    const pending = await pendingSignup();
    expect(
      (await api('PATCH', `/portal-users/${pending.id}`, dispatcher, { status: 'active' }))
        .statusCode,
    ).toBe(409);
    const { id: customerId } = await t.customer();
    const user = await t.portalUser(customerId);
    expect(
      (await api('PATCH', `/portal-users/${user.id}`, dispatcher, { status: 'pending' }))
        .statusCode,
    ).toBe(400);
    expect((await api('PATCH', `/portal-users/${user.id}`, dispatcher, {})).statusCode).toBe(400);
    expect(
      (await api('PATCH', `/portal-users/${user.id}`, technician, { canApprove: false }))
        .statusCode,
    ).toBe(403);
    expect(
      (await api('PATCH', `/portal-users/${user.id}`, undefined, { canApprove: false })).statusCode,
    ).toBe(401);
    expect((await api('GET', `/customers/${customerId}/portal-users`, technician)).statusCode).toBe(
      403,
    );
    expect(
      (await api('GET', '/customers/00000000-0000-4000-8000-000000000000/portal-users', dispatcher))
        .statusCode,
    ).toBe(404);
    expect(
      (
        await api('PATCH', '/portal-users/00000000-0000-4000-8000-000000000000', dispatcher, {
          canApprove: true,
        })
      ).statusCode,
    ).toBe(404);
  });
});
