/**
 * Wave 3 office and field fixes (one block per finding):
 *
 * - team-office-b F-1: "cancel at the end of the period" for memberships billed by invoice (Glacier).
 * - team-office-b F-7: only owners re-price an agreement or end a membership.
 * - team-office-b F-16: no invoice is issued with nothing to bill; no "pay now" message for $0.
 * - team-office-b F-5: the API decides "days overdue" in Miami calendar days.
 * - team-office-b F-6: a fully refunded payment is not "collected".
 * - team-office-b F-13: pdf-url is absolute when PUBLIC_API_URL is set.
 * - team-office-b F-18: shared money parser (packages/shared/src/format.test.ts).
 * - ux-copy F-5: preferred visit times as stable keys.
 * - client-auth F-7: the public business info carries hours, holidays and the office phone.
 * - team-office-a F-1: canceled jobs can be reopened.
 * - team-field F-1, 2, 4, 5, 6, 8, 9, 11, 12, 13 and 3 (API part).
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  FIELD_SETTINGS_KEYS,
  type EstimateDto,
  type InvoiceDto,
  type JobDetailDto,
  type JobDto,
  type MyJobsDto,
  type PortalServiceRequestDto,
  type ServiceRequestDto,
  type TeamMembershipDto,
} from '@ias/shared';
import { buildApp } from '../src/app';
import { auditLog, estimates, invoices, jobEvents, memberships, payments, priceBookItems } from '../src/db/schema';
import { setStripeForTests } from '../src/lib/stripe';
import { overdueDays } from '../src/modules/invoices/dto';
import { startJob } from '../src/modules/jobs/service';
import { endMembershipsAtPeriodEnd, glacierPeriodEnd } from '../src/modules/memberships/billing';
import { addMonths, localDate } from '../src/modules/memberships/schedule';
import { notify } from '../src/modules/notifications/service';
import type * as NotificationsService from '../src/modules/notifications/service';
import { FakeStripe } from '../src/modules/payments/testing/fake-stripe';
import { createInvoice, STRIPE_TEST_ENV } from '../src/modules/payments/testing/fixtures';
import { seedPriceBook } from '../src/modules/pricebook/seed';
import { SIGNATURE_PNG, completeJob, createJob, type JobFixture } from '../src/modules/estimates/testing';
import { localDayInstant, seedJob, seedScheduledJob } from '../src/modules/jobs/test-utils';
import { setupTestApp, testConfig, type TestActor, type TestContext } from './helpers';

vi.mock('../src/modules/notifications/service', async (importOriginal) => {
  const actual = await importOriginal<typeof NotificationsService>();
  return { ...actual, notify: vi.fn(actual.notify) };
});

const fake = new FakeStripe();
let t: TestContext;
let owner: TestActor;
let dispatcher: TestActor;
let tech: TestActor;
let customer: { id: string; propertyId: string };
let items: Record<string, string>;

const TZ = DEFAULT_SETTINGS.timezone;

beforeAll(async () => {
  t = await setupTestApp(STRIPE_TEST_ENV);
  setStripeForTests(fake.asStripe());
});
beforeEach(async () => {
  await t.reset();
  fake.reset();
  vi.mocked(notify).mockClear();
  owner = await t.staff('owner');
  dispatcher = await t.staff('dispatcher');
  tech = await t.staff('technician', { name: 'Mike Field' });
  customer = await t.customer({ displayName: 'Ashley Field', firstName: 'Ashley' });
  await seedPriceBook(t.db);
  const rows = await t.db.select({ id: priceBookItems.id, code: priceBookItems.code }).from(priceBookItems);
  items = Object.fromEntries(rows.map((r) => [r.code, r.id]));
});
afterAll(async () => {
  setStripeForTests(null);
  await t.close();
});

const notified = () => vi.mocked(notify).mock.calls.map((c) => c[1]);
const notifiedKeys = () => notified().map((n) => n.key);

function call(actor: TestActor | null, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return t.app.inject({
    method,
    url,
    ...(actor ? { headers: actor.headers } : {}),
    ...(payload !== undefined ? { payload } : {}),
  });
}

async function glacier(extra: Record<string, unknown> = {}) {
  const business = await t.customer({ type: 'commercial', displayName: 'Doral Medical Plaza' });
  const res = await call(owner, 'POST', '/api/v1/team/memberships/glacier', {
    customerId: business.id,
    priceCents: 120000,
    billingInterval: 'quarter',
    ...extra,
  });
  expect(res.statusCode).toBe(201);
  return { business, membership: res.json() as TeamMembershipDto };
}

function newJob(extra: Partial<JobFixture> = {}) {
  return createJob(t.db, { customerId: customer.id, propertyId: customer.propertyId, technicianIds: [tech.id], ...extra });
}

async function draftEstimate(jobId: string, actor: TestActor = owner, codes: string[] = ['CAP-DUAL']): Promise<EstimateDto> {
  const created: EstimateDto = (await call(actor, 'POST', '/api/v1/team/estimates', { jobId, title: 'Repair' })).json();
  for (const code of codes) {
    const res = await call(actor, 'POST', `/api/v1/team/estimates/${created.id}/options/${created.options[0]!.id}/lines`, {
      priceBookItemId: items[code],
    });
    expect(res.statusCode).toBe(201);
  }
  return created;
}

// ---------------------------------------------------------------------------
// Memberships
// ---------------------------------------------------------------------------

describe('Glacier: cancel at the end of the paid period (team-office-b F-1)', () => {
  it('schedules the cancellation at the next billing boundary, keeps benefits until then, and the worker ends it', async () => {
    const { membership } = await glacier({ startDate: '2026-10-01' });
    vi.mocked(notify).mockClear();
    const res = await call(owner, 'POST', `/api/v1/team/memberships/${membership.id}/cancel`, { mode: 'period_end' });
    expect(res.statusCode).toBe(200);
    const body: TeamMembershipDto = res.json();
    expect(body.status).toBe('active');
    expect(body.cancelAtPeriodEnd).toBe(true);
    expect(body.benefitsActive).toBe(true);
    expect(body.currentPeriodEnd).toBeTruthy();
    // Quarterly from Oct 1: the next boundary after today.
    const expected = glacierPeriodEnd({ startedAt: new Date('2026-10-01T04:00:00Z'), billingInterval: 'quarter' }, new Date(), TZ);
    expect(new Date(body.currentPeriodEnd!).getTime()).toBe(expected.getTime());
    expect(expected.getTime()).toBeGreaterThan(Date.now());
    expect(notifiedKeys()).toEqual(['membership_canceled']);
    const [audit] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'membership.cancel_scheduled'));
    expect(audit!.metadata).toMatchObject({ plan: 'glacier', mode: 'period_end' });

    // Not yet: the worker leaves it alone before the date.
    expect(await endMembershipsAtPeriodEnd(t.db, new Date())).toBe(0);
    // On the day: ended, status canceled, nothing twice.
    expect(await endMembershipsAtPeriodEnd(t.db, new Date(expected.getTime() + 60_000))).toBe(1);
    const [row] = await t.db.select().from(memberships).where(eq(memberships.id, membership.id));
    expect(row).toMatchObject({ status: 'canceled', cancelAtPeriodEnd: false });
    expect(row!.canceledAt!.getTime()).toBe(expected.getTime());
    expect(await endMembershipsAtPeriodEnd(t.db, new Date(expected.getTime() + 60_000))).toBe(0);
  });

  it('computes period boundaries from the start date and billing interval', () => {
    const start = new Date('2026-01-31T05:00:00Z'); // Jan 31, local midnight
    const monthly = glacierPeriodEnd({ startedAt: start, billingInterval: 'month' }, new Date('2026-02-10T12:00:00Z'), TZ);
    expect(localDate(monthly, TZ)).toBe(addMonths('2026-01-31', 1)); // Feb 28
    const yearly = glacierPeriodEnd({ startedAt: start, billingInterval: 'year' }, new Date('2026-06-01T12:00:00Z'), TZ);
    expect(localDate(yearly, TZ)).toBe('2027-01-31');
    const later = glacierPeriodEnd({ startedAt: start, billingInterval: 'quarter' }, new Date('2026-12-16T12:00:00Z'), TZ);
    expect(localDate(later, TZ)).toBe('2027-01-31');
  });

  it('"immediate" still ends a Glacier agreement right away', async () => {
    const { membership } = await glacier();
    const res = await call(owner, 'POST', `/api/v1/team/memberships/${membership.id}/cancel`, { mode: 'immediate', reason: 'Closed' });
    expect(res.json()).toMatchObject({ status: 'canceled', cancelReason: 'Closed' });
  });
});

describe('only owners change agreement terms or end memberships (team-office-b F-7)', () => {
  it('dispatchers get 403 on price/billing changes and cancellation, but still create and edit the rest', async () => {
    const { membership } = await glacier();
    const url = `/api/v1/team/memberships/${membership.id}`;
    expect((await call(dispatcher, 'PATCH', url, { priceCents: 1 })).statusCode).toBe(403);
    expect((await call(dispatcher, 'PATCH', url, { billingInterval: 'year' })).statusCode).toBe(403);
    expect((await call(dispatcher, 'PATCH', url, { agreementNotes: 'Gate code 1234' })).statusCode).toBe(200);
    expect((await call(dispatcher, 'POST', `${url}/cancel`, { mode: 'immediate' })).statusCode).toBe(403);
    expect((await call(tech, 'POST', `${url}/cancel`, { mode: 'immediate' })).statusCode).toBe(403);
    const business = await t.customer({ type: 'commercial' });
    expect(
      (await call(dispatcher, 'POST', '/api/v1/team/memberships/glacier', { customerId: business.id, priceCents: 50000, billingInterval: 'month' }))
        .statusCode,
    ).toBe(201);
    expect((await call(owner, 'PATCH', url, { priceCents: 99900 })).json()).toMatchObject({ priceCents: 99900 });
    expect((await call(owner, 'POST', `${url}/cancel`, { mode: 'immediate' })).statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

describe('issuing invoices (team-office-b F-16)', () => {
  it('refuses an invoice with no lines (nothing_to_bill) and sends no payment message for a $0 balance', async () => {
    const job = await newJob();
    await completeJob(t.db, job.id);
    const built = await call(dispatcher, 'POST', `/api/v1/team/invoices/from-job/${job.id}`, { issue: false });
    const draft: InvoiceDto = built.json().invoice;
    expect(draft.status).toBe('draft');
    // Waive the only fee: $0, no lines.
    const repriced = await call(dispatcher, 'POST', `/api/v1/team/invoices/${draft.id}/reprice`, {
      overrides: { waiveDiagnosticFee: true },
      reason: 'Goodwill',
    });
    expect(repriced.json()).toMatchObject({ totalCents: 0, lines: [] });
    vi.mocked(notify).mockClear();
    const issued = await call(dispatcher, 'POST', `/api/v1/team/invoices/${draft.id}/issue`);
    expect(issued.statusCode).toBe(409);
    expect(issued.json().error.code).toBe('nothing_to_bill');
    expect(notifiedKeys()).toEqual([]);
    const [row] = await t.db.select().from(invoices).where(eq(invoices.id, draft.id));
    expect(row!.status).toBe('draft');
    // Resending a fully paid invoice is refused too.
    const paidCustomer = await t.customer();
    const paid = await createInvoice(t.db, { customerId: paidCustomer.id, totalCents: 1000, status: 'paid' });
    await t.db.update(invoices).set({ amountPaidCents: 1000 }).where(eq(invoices.id, paid.id));
    expect((await call(dispatcher, 'POST', `/api/v1/team/invoices/${paid.id}/send`)).statusCode).toBe(409);
  });
});

describe('days overdue come from the API in Miami calendar days (team-office-b F-5)', () => {
  it('is 0 on the due date, 1 the next local day, and matches the overdue flag', async () => {
    const dueAt = new Date('2026-12-10T21:00:00Z'); // Dec 10, 4 PM Miami
    const invoice = await createInvoice(t.db, { customerId: customer.id, totalCents: 10000 });
    await t.db.update(invoices).set({ dueAt, issuedAt: dueAt }).where(eq(invoices.id, invoice.id));
    const row = (await t.db.select().from(invoices).where(eq(invoices.id, invoice.id)))[0]!;
    expect(overdueDays(row, new Date('2026-12-10T23:59:00Z'), TZ)).toBe(0); // still Dec 10 in Miami (6:59 PM)
    expect(overdueDays(row, new Date('2026-12-11T05:01:00Z'), TZ)).toBe(1); // 00:01 Dec 11 Miami
    expect(overdueDays(row, new Date('2026-12-24T12:00:00Z'), TZ)).toBe(14);
    const dto = await call(owner, 'GET', `/api/v1/team/invoices/${invoice.id}`);
    expect(dto.json().daysOverdue).toBeGreaterThanOrEqual(5);
    expect(dto.json().overdue).toBe(true);
    const list = await call(owner, 'GET', '/api/v1/team/invoices?unpaid=true');
    expect(list.json().items[0]).toMatchObject({ id: invoice.id, overdue: true, daysOverdue: dto.json().daysOverdue });
    // Paid: never overdue.
    await t.db.update(invoices).set({ status: 'paid', amountPaidCents: 10000 }).where(eq(invoices.id, invoice.id));
    expect((await call(owner, 'GET', `/api/v1/team/invoices/${invoice.id}`)).json()).toMatchObject({ overdue: false, daysOverdue: 0 });
  });
});

describe('reports: collected is net of refunds (team-office-b F-6)', () => {
  it('does not count a fully refunded cash payment', async () => {
    const invoice = await createInvoice(t.db, { customerId: customer.id, totalCents: 25000 });
    const paid = await call(owner, 'POST', `/api/v1/team/invoices/${invoice.id}/payments/offline`, { method: 'cash', amountCents: 100 });
    const kept = await call(owner, 'POST', `/api/v1/team/invoices/${invoice.id}/payments/offline`, { method: 'cash', amountCents: 2408 });
    expect(kept.statusCode).toBe(201);
    expect((await call(owner, 'POST', `/api/v1/team/payments/${paid.json().id}/refund`, {})).statusCode).toBe(200);
    const summary = (await call(owner, 'GET', '/api/v1/team/reports/summary')).json();
    expect(summary.collected).toMatchObject({ count: 1, totalCents: 2408 });
    expect(summary.collected.byMethod).toEqual([{ method: 'cash', count: 1, amountCents: 2408 }]);
    const rows = await t.db.select().from(payments);
    expect(rows.find((p) => p.id === paid.json().id)!.status).toBe('refunded');
  });
});

describe('pdf-url is absolute when the API knows its address (team-office-b F-13)', () => {
  it('prefixes PUBLIC_API_URL; stays relative without it', async () => {
    const invoice = await createInvoice(t.db, { customerId: customer.id, totalCents: 1000 });
    const relative = await call(owner, 'GET', `/api/v1/team/invoices/${invoice.id}/pdf-url`);
    expect(relative.json().url).toMatch(/^\/api\/v1\/files\//);
    const config = testConfig({ ...STRIPE_TEST_ENV, PUBLIC_API_URL: 'https://api.iasflorida.com/' });
    const app = await buildApp({ config, db: t.db, logger: false });
    await app.ready();
    try {
      const absolute = await app.inject({ method: 'GET', url: `/api/v1/team/invoices/${invoice.id}/pdf-url`, headers: owner.headers });
      expect(absolute.json().url).toMatch(/^https:\/\/api\.iasflorida\.com\/api\/v1\/files\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    } finally {
      await app.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Requests and public business info
// ---------------------------------------------------------------------------

describe('preferred visit times are stable keys (ux-copy F-5)', () => {
  it('stores the keys plus the note and returns them to both apps; legacy text keeps working', async () => {
    const me = await t.portalUser(customer.id, { name: 'Ashley' });
    const res = await call(me, 'POST', '/api/v1/portal/requests', {
      kind: 'repair',
      propertyId: customer.propertyId,
      description: 'Warm air upstairs',
      preferredTimeSlots: ['weekdayMorning', 'saturday'],
      preferredTimesNote: 'call before coming',
    });
    expect(res.statusCode).toBe(201);
    const created: PortalServiceRequestDto = res.json();
    expect(created).toMatchObject({
      preferredTimeSlots: ['weekdayMorning', 'saturday'],
      preferredTimesNote: 'call before coming',
      preferredTimes: 'weekdayMorning · saturday · call before coming',
    });
    const office = (await call(dispatcher, 'GET', '/api/v1/team/requests')).json().items as ServiceRequestDto[];
    expect(office.find((r) => r.id === created.id)).toMatchObject({ preferredTimeSlots: ['weekdayMorning', 'saturday'], preferredTimesNote: 'call before coming' });

    const legacy = await call(me, 'POST', '/api/v1/portal/requests', {
      kind: 'maintenance',
      propertyId: customer.propertyId,
      description: 'Yearly check',
      preferredTimes: 'Weekday mornings · Saturday',
    });
    expect(legacy.statusCode).toBe(201);
    expect(legacy.json()).toMatchObject({ preferredTimeSlots: [], preferredTimesNote: 'Weekday mornings · Saturday' });
    const bad = await call(me, 'POST', '/api/v1/portal/requests', {
      kind: 'repair',
      propertyId: customer.propertyId,
      description: 'x',
      preferredTimeSlots: ['tomorrow'],
    });
    expect(bad.statusCode).toBe(400);
  });
});

describe('public business info (client-auth F-7) and the Deep Freeze extra-system price', () => {
  it('returns the office hours, holidays, phone and the extra-system price, and follows the settings', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/business-info' })).json().deepFreezeExtraSystemMonthlyCents).toBe(2500);
    const saved = await call(owner, 'PUT', '/api/v1/team/settings', {
      ...DEFAULT_SETTINGS,
      holidays: ['2026-12-25'],
      deepFreezeExtraSystemMonthlyCents: 3000,
    });
    expect(saved.statusCode).toBe(200);
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/business-info' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      holidays: ['2026-12-25'],
      phone: '+17863727744',
      phoneDisplay: '(786) 372-7744',
      email: 'jobs@iasflorida.com',
      officeHours: DEFAULT_SETTINGS.officeHours,
      deepFreezeExtraSystemMonthlyCents: 3000,
    });
    expect(res.json()).not.toHaveProperty('membershipGraceDays');
  });
});

describe('client app needs: payments by invoice and the language of a pending account', () => {
  it('GET /portal/payments honours invoiceId', async () => {
    const me = await t.portalUser(customer.id);
    const a = await createInvoice(t.db, { customerId: customer.id, totalCents: 10000 });
    const b = await createInvoice(t.db, { customerId: customer.id, totalCents: 20000 });
    await call(owner, 'POST', `/api/v1/team/invoices/${a.id}/payments/offline`, { method: 'cash', amountCents: 10000 });
    await call(owner, 'POST', `/api/v1/team/invoices/${b.id}/payments/offline`, { method: 'cash', amountCents: 5000 });
    const all = await call(me, 'GET', '/api/v1/portal/payments');
    expect(all.json().items).toHaveLength(2);
    const onlyB = await call(me, 'GET', `/api/v1/portal/payments?invoiceId=${b.id}`);
    expect(onlyB.statusCode).toBe(200);
    expect(onlyB.json().items.map((p: { amountCents: number }) => p.amountCents)).toEqual([5000]);
    // Another customer's invoice: an empty page, never their payments.
    const other = await t.customer();
    const theirs = await createInvoice(t.db, { customerId: other.id, totalCents: 1000 });
    await call(owner, 'POST', `/api/v1/team/invoices/${theirs.id}/payments/offline`, { method: 'cash', amountCents: 1000 });
    expect((await call(me, 'GET', `/api/v1/portal/payments?invoiceId=${theirs.id}`)).json().items).toEqual([]);
    expect((await call(me, 'GET', '/api/v1/portal/payments?invoiceId=nope')).statusCode).toBe(400);
  });

  it('a pending account may save its language and nothing else', async () => {
    const pending = await t.portalUser(null, { name: 'Waiting Person', language: 'en' });
    const ok = await call(pending, 'PATCH', '/api/v1/portal/me', { language: 'es' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ pending: true, next: 'awaiting_approval', who: expect.objectContaining({ id: pending.id, language: 'es', status: 'pending' }) });
    expect((await call(pending, 'PATCH', '/api/v1/portal/me', { name: 'New Name' })).statusCode).toBe(403);
    expect((await call(pending, 'PATCH', '/api/v1/portal/me', { language: 'en', smsConsent: true })).statusCode).toBe(403);
    expect((await call(pending, 'GET', '/api/v1/portal/me')).statusCode).toBe(403);
    expect((await call(null, 'PATCH', '/api/v1/portal/me', { language: 'es' })).statusCode).toBe(401);
    // Approved accounts keep the full profile update.
    const approved = await t.portalUser(customer.id, { language: 'en' });
    const full = await call(approved, 'PATCH', '/api/v1/portal/me', { language: 'es', name: 'Ashley F.' });
    expect(full.statusCode).toBe(200);
    expect(full.json().user).toMatchObject({ language: 'es', name: 'Ashley F.' });
  });
});

// ---------------------------------------------------------------------------
// Jobs: reopen and field rules
// ---------------------------------------------------------------------------

/** Noon (Miami) `daysFromToday` days from today, as a Date. */
const localNoon = (daysFromToday: number) => new Date(localDayInstant(daysFromToday, 12 * 60));
const iso = (d: Date) => d.toISOString();

describe('reopening a canceled job (team-office-a F-1)', () => {
  it('returns a future-window job to scheduled (customer told), a past one to unscheduled, audits and logs the timeline', async () => {
    const future = await seedScheduledJob(t.db, customer, iso(localNoon(3)), [tech.id]);
    expect((await call(dispatcher, 'POST', `/api/v1/team/jobs/${future.id}/reopen`)).statusCode).toBe(409);
    await call(dispatcher, 'POST', `/api/v1/team/jobs/${future.id}/cancel`, { reason: 'Customer fixed it' });
    vi.mocked(notify).mockClear();
    const reopened = await call(dispatcher, 'POST', `/api/v1/team/jobs/${future.id}/reopen`);
    expect(reopened.statusCode).toBe(200);
    expect(reopened.json<JobDto>()).toMatchObject({ status: 'scheduled', canceledAt: null, cancelReason: null });
    expect(reopened.json<JobDto>().window).not.toBeNull();
    expect(notifiedKeys()).toEqual(['job_scheduled']);
    const events = await t.db.select().from(jobEvents).where(eq(jobEvents.jobId, future.id));
    // A typed event the apps label ("Job reopened"), with the old cancel reason as its note.
    expect(events.filter((e) => e.type === 'reopened').map((e) => e.note)).toEqual(['Had been canceled: Customer fixed it']);
    const [audit] = await t.db.select().from(auditLog).where(and(eq(auditLog.entityId, future.id), eq(auditLog.action, 'job.reopened')));
    expect(audit!.metadata).toMatchObject({ status: 'scheduled', windowKept: true, previousCancelReason: 'Customer fixed it' });

    const past = await seedScheduledJob(t.db, customer, '2026-11-02T14:00:00.000Z', [tech.id]);
    await call(dispatcher, 'POST', `/api/v1/team/jobs/${past.id}/cancel`, { reason: 'Rain' });
    const again = await call(owner, 'POST', `/api/v1/team/jobs/${past.id}/reopen`);
    expect(again.json<JobDto>()).toMatchObject({ status: 'unscheduled', window: null });
    expect((await call(tech, 'POST', `/api/v1/team/jobs/${past.id}/reopen`)).statusCode).toBe(403);
  });

  it('refuses while a non-void invoice exists for the job', async () => {
    const job = await seedJob(t.db, customer);
    await call(dispatcher, 'POST', `/api/v1/team/jobs/${job.id}/cancel`, { reason: 'x' });
    const invoice = await createInvoice(t.db, { customerId: customer.id, jobId: job.id, totalCents: 1000 });
    const refused = await call(dispatcher, 'POST', `/api/v1/team/jobs/${job.id}/reopen`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.message).toMatch(/invoice/);
    await t.db.update(invoices).set({ status: 'void' }).where(eq(invoices.id, invoice.id));
    expect((await call(dispatcher, 'POST', `/api/v1/team/jobs/${job.id}/reopen`)).statusCode).toBe(200);
  });
});

describe('field rules (team-field F-5, F-6, F-8, F-9, F-4)', () => {
  it('"on my way" and "start" only on the day of the visit; an unscheduled assigned job can start', async () => {
    const sunday = await seedScheduledJob(t.db, customer, iso(localNoon(4)), [tech.id]);
    const enRoute = await call(tech, 'POST', `/api/v1/team/jobs/${sunday.id}/en-route`, {});
    expect(enRoute.statusCode).toBe(409);
    expect(enRoute.json().error.message).toMatch(/another day/);
    expect((await call(tech, 'POST', `/api/v1/team/jobs/${sunday.id}/start`, {})).statusCode).toBe(409);
    expect(notifiedKeys()).toEqual([]);

    const today = await seedScheduledJob(t.db, customer, iso(localNoon(0)), [tech.id]);
    expect((await call(tech, 'POST', `/api/v1/team/jobs/${today.id}/en-route`, {})).statusCode).toBe(200);
    expect(notifiedKeys()).toEqual(['tech_en_route']);
    expect((await call(tech, 'POST', `/api/v1/team/jobs/${today.id}/start`, {})).json<JobDto>().status).toBe('in_progress');

    const unscheduled = await seedJob(t.db, customer, {}, [tech.id]);
    expect((await call(tech, 'POST', `/api/v1/team/jobs/${unscheduled.id}/start`, {})).json<JobDto>().status).toBe('in_progress');
    const unassigned = await seedJob(t.db, customer);
    expect((await call(dispatcher, 'POST', `/api/v1/team/jobs/${unassigned.id}/start`, {})).statusCode).toBe(409);
  });

  it('the after-hours fee follows the booked window, with the office override kept', async () => {
    // Friday 8 PM Miami (Jan 23 2027 01:00Z) is after hours whatever the clock says when the job starts.
    const night = await call(dispatcher, 'POST', '/api/v1/team/jobs', {
      customerId: customer.id,
      propertyId: customer.propertyId,
      type: 'service_call',
      summary: 'No cooling',
      window: { start: '2027-01-23T01:00:00.000Z', end: '2027-01-23T03:00:00.000Z' },
      technicianIds: [tech.id],
    });
    expect(night.statusCode).toBe(201);
    const jobId = night.json().job.id as string;
    expect(night.json().job).toMatchObject({ afterHours: true, afterHoursOverridden: false });
    // Rescheduled to a weekday morning: the fee goes away.
    const moved = await call(dispatcher, 'POST', `/api/v1/team/jobs/${jobId}/schedule`, {
      start: '2027-01-20T14:00:00.000Z',
      end: '2027-01-20T16:00:00.000Z',
      technicianIds: [tech.id],
    });
    expect(moved.json().job.afterHours).toBe(false);
    // The office says otherwise: kept through a reschedule.
    await call(dispatcher, 'PATCH', `/api/v1/team/jobs/${jobId}`, { afterHours: true });
    const movedAgain = await call(dispatcher, 'POST', `/api/v1/team/jobs/${jobId}/schedule`, {
      start: '2027-01-21T14:00:00.000Z',
      end: '2027-01-21T16:00:00.000Z',
      technicianIds: [tech.id],
    });
    expect(movedAgain.json().job).toMatchObject({ afterHours: true, afterHoursOverridden: true });

    // Starting a daytime job in the evening keeps the regular rate: the window decides, not the tap.
    const todayNoon = localNoon(0);
    const booked = await seedScheduledJob(t.db, customer, iso(todayNoon), [tech.id]);
    const evening = new Date(todayNoon.getTime() + 8 * 3_600_000);
    const result = await startJob(t.db, { id: tech.id, role: 'technician', name: 'Mike' }, booked.id, {}, evening);
    expect(result.job.afterHours).toBe(false);
  });

  it('the completion message only mentions an invoice when one exists', async () => {
    const member = await t.customer({ language: 'es' });
    const noCharge = await seedScheduledJob(t.db, member, iso(localNoon(0)), [tech.id], {
      type: 'maintenance',
      diagnosticVisit: false,
      status: 'in_progress',
    });
    await call(tech, 'POST', `/api/v1/team/jobs/${noCharge.id}/complete`, { workSummary: 'Mantenimiento hecho' });
    const completion = notified().find((n) => n.key === 'job_completed')!;
    expect(String(completion.vars.billingNote)).toContain('no tiene cargo');
    expect(String(completion.vars.billingNote)).not.toContain('factura');

    vi.mocked(notify).mockClear();
    const billable = await seedScheduledJob(t.db, customer, iso(localNoon(0)), [tech.id], { type: 'service_call', status: 'in_progress' });
    const done = await call(tech, 'POST', `/api/v1/team/jobs/${billable.id}/complete`, { workSummary: 'Diagnosed' });
    expect(done.json().invoiceId).toBeTruthy();
    const billed = notified().find((n) => n.key === 'job_completed')!;
    expect(String(billed.vars.billingNote)).toContain('your invoice');
  });

  it('canceled jobs of the day stay in My day, and the job detail lists every estimate with its status', async () => {
    const job = await seedScheduledJob(t.db, customer, iso(localNoon(0)), [tech.id]);
    await call(dispatcher, 'POST', `/api/v1/team/jobs/${job.id}/cancel`, { reason: 'Customer away' });
    const mine: MyJobsDto = (await call(tech, 'GET', '/api/v1/team/my/jobs')).json();
    expect(mine.jobs.map((j) => [j.id, j.status])).toEqual([[job.id, 'canceled']]);

    const other = await newJob();
    const declined = await draftEstimate(other.id);
    await call(owner, 'POST', `/api/v1/team/estimates/${declined.id}/send`);
    await call(owner, 'POST', `/api/v1/team/estimates/${declined.id}/decline`, { reason: 'Too expensive' });
    const draft = await draftEstimate(other.id);
    const detail: JobDetailDto = (await call(tech, 'GET', `/api/v1/team/jobs/${other.id}`)).json();
    expect(detail.estimates.map((e) => [e.id, e.status])).toEqual([
      [draft.id, 'draft'],
      [declined.id, 'declined'],
    ]);
  });
});

describe('quote-on-site items and late signatures (team-field F-1, F-2)', () => {
  it('refuses to send or sign while a $0 price-book line is unpriced, and strips the catalog hint from the description', async () => {
    const [quote] = await t.db
      .insert(priceBookItems)
      .values({ code: 'S-9041', name: 'Compressor Replacement (quote on site)', category: 'repair', unitPriceCents: 0, unit: 'each' })
      .returning();
    const job = await newJob();
    const estimate: EstimateDto = (await call(tech, 'POST', '/api/v1/team/estimates', { jobId: job.id, title: 'Compressor' })).json();
    const optionId = estimate.options[0]!.id;
    const added = await call(tech, 'POST', `/api/v1/team/estimates/${estimate.id}/options/${optionId}/lines`, { priceBookItemId: quote!.id });
    expect(added.statusCode).toBe(201);
    const line = (added.json() as EstimateDto).options[0]!.lines[0]!;
    expect(line.description).toBe('Compressor Replacement');
    const send = await call(tech, 'POST', `/api/v1/team/estimates/${estimate.id}/send`);
    expect(send.statusCode).toBe(409);
    expect(send.json().error.code).toBe('unpriced_lines');
    // Priced: it can go out and be signed.
    expect((await call(tech, 'PATCH', `/api/v1/team/estimates/${estimate.id}/lines/${line.id}`, { unitPriceCents: 145000 })).statusCode).toBe(200);
    expect((await call(tech, 'POST', `/api/v1/team/estimates/${estimate.id}/send`)).statusCode).toBe(200);
    // A manual $0 "included" line is still allowed.
    const other = await newJob();
    const free: EstimateDto = (await call(tech, 'POST', '/api/v1/team/estimates', { jobId: other.id, title: 'Free' })).json();
    await call(tech, 'POST', `/api/v1/team/estimates/${free.id}/options/${free.options[0]!.id}/lines`, {
      kind: 'service',
      description: 'Filter included',
      unitPriceCents: 0,
    });
    expect((await call(tech, 'POST', `/api/v1/team/estimates/${free.id}/send`)).statusCode).toBe(200);
  });

  it('a signature after the visit was completed builds the invoice; a second one on an invoiced visit is refused', async () => {
    const job = await newJob();
    const estimate = await draftEstimate(job.id);
    await call(owner, 'POST', `/api/v1/team/estimates/${estimate.id}/send`);
    await completeJob(t.db, job.id);
    // Nothing billable at completion (no approved work): no invoice yet.
    expect(await t.db.select().from(invoices).where(eq(invoices.jobId, job.id))).toEqual([]);
    const signed = await call(tech, 'POST', `/api/v1/team/estimates/${estimate.id}/sign`, {
      optionId: estimate.options[0]!.id,
      signerName: 'Ashley Field',
      signaturePng: SIGNATURE_PNG,
    });
    expect(signed.statusCode).toBe(200);
    expect(signed.json().status).toBe('approved');
    const [invoice] = await t.db.select().from(invoices).where(eq(invoices.jobId, job.id));
    expect(invoice).toMatchObject({ status: 'open', estimateId: estimate.id });
    expect(invoice!.totalCents).toBeGreaterThan(0);
    const [audit] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'invoice.created_after_signature'));
    expect(audit!.metadata).toMatchObject({ estimateId: estimate.id, jobId: job.id });

    // Another estimate signed on the same (now invoiced) visit: refused with a clear message.
    const second = await draftEstimate(job.id, owner, ['CAP-DUAL']);
    await call(owner, 'POST', `/api/v1/team/estimates/${second.id}/send`);
    const refused = await call(tech, 'POST', `/api/v1/team/estimates/${second.id}/sign`, {
      optionId: second.options[0]!.id,
      signerName: 'Ashley Field',
      signaturePng: SIGNATURE_PNG,
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.message).toMatch(/already invoiced/);
    const [row] = await t.db.select().from(estimates).where(eq(estimates.id, second.id));
    expect(row!.status).toBe('sent');
  });
});

describe('small field fixes (team-field F-11, F-12, F-13, F-3)', () => {
  it('technicians get only the field settings; the office keeps the whole document', async () => {
    expect((await call(tech, 'GET', '/api/v1/team/settings')).statusCode).toBe(403);
    expect((await call(dispatcher, 'GET', '/api/v1/team/settings')).statusCode).toBe(200);
    const field = await call(tech, 'GET', '/api/v1/team/settings/field');
    expect(field.statusCode).toBe(200);
    expect(Object.keys(field.json()).sort()).toEqual([...FIELD_SETTINGS_KEYS].sort());
    expect(field.json()).not.toHaveProperty('deepFreezeMonthlyCents');
    expect(field.json().regularHours).toEqual(DEFAULT_SETTINGS.regularHours);
  });

  it('GET /team/payments without invoiceId answers 400 for a technician', async () => {
    const res = await call(tech, 'GET', '/api/v1/team/payments');
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/invoice/i);
  });

  it('a check needs its number', async () => {
    const invoice = await createInvoice(t.db, { customerId: customer.id, totalCents: 25000 });
    const url = `/api/v1/team/invoices/${invoice.id}/payments/offline`;
    const noNumber = await call(dispatcher, 'POST', url, { method: 'check', amountCents: 100 });
    expect(noNumber.statusCode).toBe(400);
    expect(noNumber.json().error.fields.reference).toBeDefined();
    expect((await call(dispatcher, 'POST', url, { method: 'check', amountCents: 100, reference: '1042' })).statusCode).toBe(201);
    expect((await call(dispatcher, 'POST', url, { method: 'cash', amountCents: 100 })).statusCode).toBe(201);
  });

  it('sticker lookups and the public landing carry the team-app link', async () => {
    const landing = await t.app.inject({ method: 'GET', url: '/api/v1/qr/vqjt-k4kp-yudw/landing' });
    expect(landing.statusCode).toBe(200);
    expect(landing.json()).toEqual({ token: 'VQJTK4KPYUDW', staffUrl: `${t.config.PUBLIC_TEAM_APP_URL}/q/VQJTK4KPYUDW` });
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/qr/not-a-token/landing' })).statusCode).toBe(404);
  });
});
