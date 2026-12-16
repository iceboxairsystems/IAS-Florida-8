import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { ReportSummaryDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { customers, invoices, jobs, priceBookItems } from '../../db/schema';
import { seedPriceBook } from '../pricebook/seed';
import { createInvoiceForCompletedJob, recalculateInvoicePaymentStatus } from '../invoices/service';
import {
  SIGNATURE_PNG,
  addPayment,
  completeJob,
  createJob,
  createMembership,
} from '../estimates/testing';
import { parseCsv } from './csv';
import { monthlyValueCents } from './service';

vi.mock('../notifications/service', async (importOriginal) =>
  (await import('../estimates/testing')).mockNotifications(await importOriginal<object>()),
);
vi.mock('../payments/service', async (importOriginal) =>
  (await import('../estimates/testing')).mockPayments(await importOriginal<object>()),
);

let t: TestContext;
let owner: TestActor;
let dispatcher: TestActor;
let tech: TestActor;
let customer: { id: string; propertyId: string };

const DAY = 86_400_000;

beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => {
  await t.reset();
  owner = await t.staff('owner', { name: 'Olga Owner' });
  dispatcher = await t.staff('dispatcher');
  tech = await t.staff('technician', { name: 'Tomás Tech' });
  customer = await t.customer({ displayName: 'Pérez, José', phone: '+13055550101' });
  await seedPriceBook(t.db);
  await t.db
    .update(priceBookItems)
    .set({ unitCostCents: 3500 })
    .where(eq(priceBookItems.code, 'CAP-DUAL'));
});
afterAll(async () => t.close());

async function call(actor: TestActor, url: string) {
  return t.app.inject({ method: 'GET', url, headers: actor.headers });
}

/** A completed job with a signed estimate (capacitor) and its invoice. */
async function signedJobInvoice(): Promise<string> {
  const job = await createJob(t.db, {
    customerId: customer.id,
    propertyId: customer.propertyId,
    technicianIds: [tech.id],
  });
  const [item] = await t.db
    .select()
    .from(priceBookItems)
    .where(eq(priceBookItems.code, 'CAP-DUAL'));
  const created = (
    await t.app.inject({
      method: 'POST',
      url: '/api/v1/team/estimates',
      headers: owner.headers,
      payload: { jobId: job.id, title: 'Repair' },
    })
  ).json();
  await t.app.inject({
    method: 'POST',
    url: `/api/v1/team/estimates/${created.id}/options/${created.options[0].id}/lines`,
    headers: owner.headers,
    payload: { priceBookItemId: item!.id },
  });
  await t.app.inject({
    method: 'POST',
    url: `/api/v1/team/estimates/${created.id}/send`,
    headers: owner.headers,
  });
  await t.app.inject({
    method: 'POST',
    url: `/api/v1/team/estimates/${created.id}/sign`,
    headers: owner.headers,
    payload: {
      optionId: created.options[0].id,
      signerName: 'José Pérez',
      signaturePng: SIGNATURE_PNG,
    },
  });
  await completeJob(t.db, job.id, new Date());
  return (await createInvoiceForCompletedJob(t.db, job.id, tech.id))!.invoiceId;
}

describe('summary report', () => {
  it('adds up sales, collections, aging, jobs, estimate conversion and memberships', async () => {
    const paidInvoice = await signedJobInvoice(); // $304.95
    await addPayment(t.db, {
      invoiceId: paidInvoice,
      customerId: customer.id,
      amountCents: 20_000,
      method: 'card',
    });
    await addPayment(t.db, {
      invoiceId: paidInvoice,
      customerId: customer.id,
      amountCents: 10_495,
      method: 'cash',
    });
    await addPayment(t.db, {
      invoiceId: paidInvoice,
      customerId: customer.id,
      amountCents: 5_000,
      method: 'card',
      status: 'failed',
    });
    await recalculateInvoicePaymentStatus(t.db, paidInvoice);

    // Declined estimate + diagnostic-only invoice that is 45 days overdue.
    const job = await createJob(t.db, {
      customerId: customer.id,
      propertyId: customer.propertyId,
      technicianIds: [tech.id],
      type: 'emergency',
    });
    const declined = (
      await t.app.inject({
        method: 'POST',
        url: '/api/v1/team/estimates',
        headers: owner.headers,
        payload: { jobId: job.id, title: 'Coil' },
      })
    ).json();
    const [item] = await t.db
      .select()
      .from(priceBookItems)
      .where(eq(priceBookItems.code, 'UV-LIGHT'));
    await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/estimates/${declined.id}/options/${declined.options[0].id}/lines`,
      headers: owner.headers,
      payload: { priceBookItemId: item!.id },
    });
    await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/estimates/${declined.id}/send`,
      headers: owner.headers,
    });
    await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/estimates/${declined.id}/decline`,
      headers: owner.headers,
      payload: {},
    });
    await completeJob(t.db, job.id, new Date());
    const overdue = (await createInvoiceForCompletedJob(t.db, job.id, null))!.invoiceId;
    await t.db
      .update(invoices)
      .set({ dueAt: new Date(Date.now() - 45 * DAY) })
      .where(eq(invoices.id, overdue));
    // And one from long ago: outside the range, but still owed (90+ days).
    const oldJob = await createJob(t.db, {
      customerId: customer.id,
      propertyId: customer.propertyId,
    });
    await completeJob(t.db, oldJob.id, new Date());
    const ancient = (await createInvoiceForCompletedJob(t.db, oldJob.id, null))!.invoiceId;
    const longAgo = new Date(Date.now() - 120 * DAY);
    await t.db
      .update(invoices)
      .set({ issuedAt: longAgo, dueAt: longAgo })
      .where(eq(invoices.id, ancient));
    await t.db.update(jobs).set({ completedAt: longAgo }).where(eq(jobs.id, oldJob.id));

    await createMembership(t.db, customer.id);
    const business = await t.customer({ type: 'commercial' });
    await createMembership(t.db, business.id, {
      plan: 'glacier',
      priceCents: 90_000,
      billingInterval: 'quarter',
    });
    await createMembership(t.db, business.id, { plan: 'deep_freeze', status: 'canceled' });

    const res = await call(owner, '/api/v1/team/reports/summary');
    expect(res.statusCode).toBe(200);
    const s: ReportSummaryDto = res.json();
    expect(s.range.timezone).toBe('America/New_York');
    expect(s.invoiced).toMatchObject({
      count: 2,
      totalCents: 30_495 + 10_593,
      itemsCents: 28_500,
      feesCents: 9_900,
    });
    expect(s.collected.totalCents).toBe(30_495);
    expect(s.collected.byMethod).toEqual([
      { method: 'card', count: 1, amountCents: 20_000 },
      { method: 'cash', count: 1, amountCents: 10_495 },
    ]);
    expect(s.outstanding).toMatchObject({ count: 2, balanceCents: 2 * 10_593 });
    expect(s.outstanding.aging).toEqual([
      { bucket: '0_30', count: 0, balanceCents: 0 },
      { bucket: '31_60', count: 1, balanceCents: 10_593 },
      { bucket: '61_90', count: 0, balanceCents: 0 },
      { bucket: '90_plus', count: 1, balanceCents: 10_593 },
    ]);
    expect(s.jobs.completed).toBe(2);
    expect(s.jobs.byType).toEqual(
      expect.arrayContaining([
        { type: 'service_call', count: 1 },
        { type: 'emergency', count: 1 },
      ]),
    );
    expect(s.jobs.byTechnician).toEqual([{ staffUserId: tech.id, name: 'Tomás Tech', count: 2 }]);
    expect(s.estimates).toEqual({
      sent: 2,
      approved: 1,
      declined: 1,
      conversionRateBps: 5000,
      approvedValueCents: 30_495,
    });
    expect(s.memberships).toMatchObject({ active: 2, mrrCents: 4_900 + 30_000 });
    expect(s.memberships.byPlan).toEqual(
      expect.arrayContaining([
        { plan: 'deep_freeze', active: 1, mrrCents: 4_900 },
        { plan: 'glacier', active: 1, mrrCents: 30_000 },
      ]),
    );
  });

  it('accepts a date range and validates it', async () => {
    const res = await call(owner, '/api/v1/team/reports/summary?from=2026-01-01&to=2026-01-31');
    expect(res.json().range).toMatchObject({ from: '2026-01-01', to: '2026-01-31' });
    expect(res.json().invoiced.count).toBe(0);
    expect(
      (await call(owner, '/api/v1/team/reports/summary?from=2026-02-01&to=2026-01-01')).statusCode,
    ).toBe(400);
    expect((await call(owner, '/api/v1/team/reports/summary?from=yesterday')).statusCode).toBe(400);
  });

  it('is for the owner only', async () => {
    expect((await call(dispatcher, '/api/v1/team/reports/summary')).statusCode).toBe(403);
    expect((await call(tech, '/api/v1/team/reports/summary')).statusCode).toBe(403);
    expect(
      (await t.app.inject({ method: 'GET', url: '/api/v1/team/reports/summary' })).statusCode,
    ).toBe(401);
  });

  it('spreads Glacier quarterly and yearly prices per month', () => {
    expect(monthlyValueCents(4900, 'month')).toBe(4900);
    expect(monthlyValueCents(90_000, 'quarter')).toBe(30_000);
    expect(monthlyValueCents(120_000, 'year')).toBe(10_000);
  });
});

describe('spreadsheet exports', () => {
  async function exportCsv(dataset: string, query = '') {
    const res = await call(owner, `/api/v1/team/reports/export/${dataset}${query}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="ias-/);
    expect(res.body.charCodeAt(0)).toBe(0xfeff);
    return parseCsv(res.body).records.map((r) => r.fields);
  }

  it('exports every dataset with a header row and accents intact', async () => {
    const invoiceId = await signedJobInvoice();
    await addPayment(t.db, {
      invoiceId,
      customerId: customer.id,
      amountCents: 10_000,
      method: 'check',
    });

    const customerRows = await exportCsv('customers.csv');
    expect(customerRows[0]).toContain('sms_consent');
    expect(customerRows[1]).toEqual(expect.arrayContaining(['Pérez, José', '(305) 555-0101']));

    const jobRows = await exportCsv('jobs');
    expect(jobRows[1]).toEqual(expect.arrayContaining(['completed', 'Tomás Tech', 'Pérez, José']));

    const estimateRows = await exportCsv('estimates');
    const header = estimateRows[0]!;
    expect(estimateRows[1]![header.indexOf('status')]).toBe('approved');
    expect(estimateRows[1]![header.indexOf('approved_total')]).toBe('304.95');
    expect(estimateRows[1]![header.indexOf('sealed_sha256')]).toMatch(/^[0-9a-f]{64}$/);

    const invoiceRows = await exportCsv('invoices');
    const ih = invoiceRows[0]!;
    expect(ih).toEqual(expect.arrayContaining(['cost', 'margin', 'balance', 'pricing_rules']));
    expect(invoiceRows[1]![ih.indexOf('total')]).toBe('304.95');
    expect(invoiceRows[1]![ih.indexOf('cost')]).toBe('35.00');
    expect(invoiceRows[1]![ih.indexOf('pricing_rules')]).toBe('Diagnostic waived — work approved');

    const lineRows = await exportCsv('invoice-lines');
    expect(lineRows[0]).toContain('unit_cost');
    expect(lineRows).toHaveLength(2);

    const paymentRows = await exportCsv('payments');
    expect(paymentRows[1]).toEqual(expect.arrayContaining(['check', 'succeeded', '100.00']));

    const priceRows = await exportCsv('pricebook');
    expect(priceRows[0]).toContain('cost');
    expect(priceRows.length).toBeGreaterThan(10);
  });

  it('neutralizes spreadsheet formulas typed into any field', async () => {
    await t.db
      .update(customers)
      .set({
        displayName: '=HYPERLINK("http://evil","Click")',
        companyName: '@SUM(1)',
        internalNotes: '-2+3',
      })
      .where(eq(customers.id, customer.id));
    const res = await call(owner, '/api/v1/team/reports/export/customers');
    expect(res.body).toContain(`"'=HYPERLINK(""http://evil"",""Click"")"`);
    expect(res.body).toContain(`'@SUM(1)`);
    expect(res.body).toContain(`'-2+3`);
    expect(res.body).not.toMatch(/,=HYPERLINK/);
  });

  it('filters by date range and by unpaid invoices', async () => {
    const invoiceId = await signedJobInvoice();
    expect(await exportCsv('invoices', '?from=2000-01-01&to=2000-12-31')).toHaveLength(1);
    expect(await exportCsv('invoices', '?unpaid=true')).toHaveLength(2);
    await addPayment(t.db, { invoiceId, customerId: customer.id, amountCents: 30_495 });
    await recalculateInvoicePaymentStatus(t.db, invoiceId);
    expect(await exportCsv('invoices', '?unpaid=true')).toHaveLength(1);
  });

  it('rejects unknown datasets and non-owners', async () => {
    expect((await call(owner, '/api/v1/team/reports/export/passwords.csv')).statusCode).toBe(400);
    expect((await call(dispatcher, '/api/v1/team/reports/export/customers.csv')).statusCode).toBe(
      403,
    );
    expect(
      (await t.app.inject({ method: 'GET', url: '/api/v1/team/reports/export/customers.csv' }))
        .statusCode,
    ).toBe(401);
  });
});
