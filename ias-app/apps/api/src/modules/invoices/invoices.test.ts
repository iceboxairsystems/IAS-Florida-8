import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { DEFAULT_SETTINGS, isAfterHours, type EstimateDto, type InvoiceDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { auditLog, invoiceLines, invoices, priceBookItems } from '../../db/schema';
import { notify } from '../notifications/service';
import { onInvoiceIssued } from '../payments/service';
import { seedPriceBook } from '../pricebook/seed';
import {
  SIGNATURE_PNG,
  addPayment,
  allKeys,
  completeJob,
  createJob,
  createMembership,
  type JobFixture,
} from '../estimates/testing';
import { createInvoiceForCompletedJob, recalculateInvoicePaymentStatus } from './service';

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
let otherTech: TestActor;
let customer: { id: string; propertyId: string };
let items: Record<string, string>;

const team = '/api/v1/team';

beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => {
  await t.reset();
  vi.mocked(notify).mockClear();
  vi.mocked(onInvoiceIssued).mockClear();
  owner = await t.staff('owner');
  dispatcher = await t.staff('dispatcher');
  tech = await t.staff('technician');
  otherTech = await t.staff('technician');
  customer = await t.customer();
  await seedPriceBook(t.db);
  await t.db
    .update(priceBookItems)
    .set({ unitCostCents: 3500 })
    .where(eq(priceBookItems.code, 'CAP-DUAL'));
  const rows = await t.db
    .select({ id: priceBookItems.id, code: priceBookItems.code })
    .from(priceBookItems);
  items = Object.fromEntries(rows.map((r) => [r.code, r.id]));
});
afterAll(async () => t.close());

async function call(actor: TestActor, method: 'GET' | 'POST', url: string, payload?: object) {
  return t.app.inject({
    method,
    url,
    headers: actor.headers,
    ...(payload !== undefined ? { payload } : {}),
  });
}

function newJob(extra: Partial<JobFixture> = {}, who = customer) {
  return createJob(t.db, {
    customerId: who.id,
    propertyId: who.propertyId,
    technicianIds: [tech.id],
    ...extra,
  });
}

/** Builds and sends an estimate for the job with one option per list of price book codes. */
async function sendEstimate(jobId: string, options: string[][]): Promise<EstimateDto> {
  const created: EstimateDto = (
    await call(owner, 'POST', `${team}/estimates`, {
      jobId,
      title: 'Repair',
      options: options.map((_, i) => ({ name: `Option ${i + 1}` })),
    })
  ).json();
  for (const [index, codes] of options.entries()) {
    for (const code of codes) {
      const res = await call(
        owner,
        'POST',
        `${team}/estimates/${created.id}/options/${created.options[index]!.id}/lines`,
        {
          priceBookItemId: items[code],
        },
      );
      expect(res.statusCode).toBe(201);
    }
  }
  const sent = await call(owner, 'POST', `${team}/estimates/${created.id}/send`);
  expect(sent.statusCode).toBe(200);
  return sent.json();
}

async function signOption(estimate: EstimateDto, index: number): Promise<void> {
  const res = await call(tech, 'POST', `${team}/estimates/${estimate.id}/sign`, {
    optionId: estimate.options[index]!.id,
    signerName: 'Carlos Ruiz',
    signaturePng: SIGNATURE_PNG,
  });
  expect(res.statusCode).toBe(200);
}

async function invoiceRow(id: string) {
  const [row] = await t.db.select().from(invoices).where(eq(invoices.id, id));
  return row!;
}

async function linesOf(id: string) {
  return t.db
    .select()
    .from(invoiceLines)
    .where(eq(invoiceLines.invoiceId, id))
    .orderBy(invoiceLines.sortOrder);
}

async function completedInvoice(
  jobExtra: Partial<JobFixture> = {},
  sign: string[] | null = ['CAP-DUAL'],
) {
  const job = await newJob(jobExtra);
  if (sign) {
    const estimate = await sendEstimate(job.id, [sign]);
    await signOption(estimate, 0);
  }
  await completeJob(t.db, job.id);
  const result = await createInvoiceForCompletedJob(t.db, job.id, tech.id);
  return { job, result };
}

describe('automatic invoice: pricing rules', () => {
  it('charges a non-member who declined the work the $99 diagnostic + 7% tax = $105.93 and issues it', async () => {
    const job = await newJob();
    const estimate = await sendEstimate(job.id, [['CAP-DUAL']]);
    await call(owner, 'POST', `${team}/estimates/${estimate.id}/decline`, { reason: 'Not now' });
    await completeJob(t.db, job.id);

    const result = await createInvoiceForCompletedJob(t.db, job.id, tech.id);
    const invoice = await invoiceRow(result!.invoiceId);
    expect(invoice).toMatchObject({
      status: 'open',
      feesCents: 9900,
      taxCents: 693,
      totalCents: 10593,
      itemsCents: 0,
      jobId: job.id,
    });
    expect(invoice.issuedAt).not.toBeNull();
    expect(invoice.dueAt!.getTime()).toBe(invoice.issuedAt!.getTime());
    expect(invoice.appliedRules).toEqual([{ code: 'diagnostic_fee_charged', amountCents: 9900 }]);
    const lines = await linesOf(invoice.id);
    expect(lines.map((l) => [l.kind, l.amountCents, l.automatic])).toEqual([
      ['diagnostic_fee', 9900, true],
    ]);

    expect(onInvoiceIssued).toHaveBeenCalledWith(expect.anything(), invoice.id);
    const sent = vi.mocked(notify).mock.calls.find((c) => c[1].key === 'invoice_sent')![1];
    expect(sent).toMatchObject({
      customerId: customer.id,
      related: { type: 'invoice', id: invoice.id },
    });
    expect(sent.vars).toEqual({
      customerName: expect.stringMatching(/^Customer \d+$/),
      invoiceNumber: `INV-${invoice.number}`,
      amount: '$105.93',
      dueDate: expect.stringMatching(/, 20\d\d$/),
      link: `${t.config.PUBLIC_CLIENT_APP_URL}/invoices/${invoice.id}`,
    });
    const audit = await t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'invoice.created'), eq(auditLog.entityId, invoice.id)));
    expect(audit[0]!.actorId).toBe(tech.id);
  });

  it('waives the diagnostic when the work was approved and completed, billing only the signed option', async () => {
    const job = await newJob();
    const estimate = await sendEstimate(job.id, [['CAP-DUAL'], ['CAP-DUAL', 'UV-LIGHT']]);
    await signOption(estimate, 1);
    await completeJob(t.db, job.id);
    const result = await createInvoiceForCompletedJob(t.db, job.id, tech.id);
    const invoice = await invoiceRow(result!.invoiceId);
    const lines = await linesOf(invoice.id);
    expect(lines.map((l) => l.description)).toEqual([
      'Dual run capacitor replacement (up to 45/5 µF)',
      'UV germicidal light, installed',
    ]);
    expect(lines.every((l) => !l.automatic)).toBe(true);
    expect(lines[0]!.priceBookItemId).toBe(items['CAP-DUAL']);
    expect(invoice.appliedRules).toEqual([
      { code: 'diagnostic_fee_waived_work_completed', amountCents: 9900 },
    ]);
    expect(invoice).toMatchObject({
      itemsCents: 78000,
      feesCents: 0,
      taxCents: 5460,
      totalCents: 83460,
      estimateId: estimate.id,
    });
    // Owner-only cost: the UV light has no cost yet, so the cost is unknown.
    expect(invoice.costCents).toBeNull();
  });

  it('bills nothing for a Deep Freeze member’s diagnostic visit with no work', async () => {
    await createMembership(t.db, customer.id);
    const { result } = await completedInvoice({}, null);
    expect(result).toBeNull();
    expect(await t.db.select().from(invoices)).toHaveLength(0);
    expect(onInvoiceIssued).not.toHaveBeenCalled();
  });

  it('gives Deep Freeze members 10% off repairs and no diagnostic fee', async () => {
    await createMembership(t.db, customer.id);
    const { result } = await completedInvoice();
    const invoice = await invoiceRow(result!.invoiceId);
    expect(invoice.appliedRules.map((r) => r.code)).toEqual([
      'diagnostic_fee_waived_member',
      'member_discount_applied',
    ]);
    expect(invoice).toMatchObject({
      itemsCents: 28500,
      discountCents: 2850,
      taxCents: 1796,
      totalCents: 25650 + 1796,
    });
    const discount = (await linesOf(invoice.id)).find((l) => l.kind === 'member_discount')!;
    expect(discount).toMatchObject({ amountCents: -2850, automatic: true });
  });

  it('adds the $175 after-hours fee to a Saturday visit for a non-member', async () => {
    const saturday = new Date('2026-12-05T15:00:00Z');
    expect(isAfterHours(saturday, DEFAULT_SETTINGS)).toBe(true);
    const { result } = await completedInvoice({
      startedAt: saturday,
      afterHours: isAfterHours(saturday, DEFAULT_SETTINGS),
    });
    const invoice = await invoiceRow(result!.invoiceId);
    expect(invoice.appliedRules.map((r) => r.code)).toEqual([
      'diagnostic_fee_waived_work_completed',
      'after_hours_fee_charged',
    ]);
    // The after-hours fee is not taxable by default.
    expect(invoice).toMatchObject({
      feesCents: 17500,
      taxCents: 1995,
      totalCents: 28500 + 17500 + 1995,
    });
  });

  it('waives the after-hours fee on member emergencies only after 30 days of membership', async () => {
    const visit = new Date('2026-12-05T15:00:00Z');
    await createMembership(t.db, customer.id, { startedAt: new Date('2026-11-20T12:00:00Z') });
    const young = await completedInvoice({ startedAt: visit, afterHours: true, emergency: true });
    expect((await invoiceRow(young.result!.invoiceId)).feesCents).toBe(17500);

    const other = await t.customer();
    await createMembership(t.db, other.id, { startedAt: new Date('2026-10-01T12:00:00Z') });
    const job = await newJob({ startedAt: visit, afterHours: true, emergency: true }, other);
    const estimate = await sendEstimate(job.id, [['CAP-DUAL']]);
    await signOption(estimate, 0);
    await completeJob(t.db, job.id);
    const old = await invoiceRow(
      (await createInvoiceForCompletedJob(t.db, job.id, null))!.invoiceId,
    );
    expect(old.feesCents).toBe(0);
    expect(old.appliedRules.map((r) => r.code)).toContain(
      'after_hours_fee_waived_member_emergency',
    );
  });

  it('adds no automatic fees or discounts for commercial (Glacier) customers', async () => {
    const business = await t.customer({ type: 'commercial', displayName: 'Brickell Tower LLC' });
    await createMembership(t.db, business.id, {
      plan: 'glacier',
      priceCents: 90000,
      billingInterval: 'quarter',
    });
    const job = await newJob({ afterHours: true }, business);
    const estimate = await sendEstimate(job.id, [['CAP-DUAL']]);
    await signOption(estimate, 0);
    await completeJob(t.db, job.id);
    const invoice = await invoiceRow(
      (await createInvoiceForCompletedJob(t.db, job.id, null))!.invoiceId,
    );
    expect(invoice).toMatchObject({ feesCents: 0, discountCents: 0, totalCents: 30495 });
    expect(invoice.appliedRules).toEqual([{ code: 'commercial_agreement_pricing' }]);
  });

  it('bills a signed installation quote once the office links it to the job that does the work', async () => {
    // Quote made by the office without a job, signed by the customer in the app.
    const quote: EstimateDto = (
      await call(owner, 'POST', `${team}/estimates`, {
        customerId: customer.id,
        propertyId: customer.propertyId,
        title: 'New system',
      })
    ).json();
    await call(
      owner,
      'POST',
      `${team}/estimates/${quote.id}/options/${quote.options[0]!.id}/lines`,
      { priceBookItemId: items['TSTAT-PROG'] },
    );
    await call(owner, 'POST', `${team}/estimates/${quote.id}/send`);
    const me = await t.portalUser(customer.id);
    const signed = await t.app.inject({
      method: 'POST',
      url: `/api/v1/portal/estimates/${quote.id}/sign`,
      headers: me.headers,
      payload: {
        optionId: quote.options[0]!.id,
        signerName: 'Ana Gómez',
        signaturePng: SIGNATURE_PNG,
      },
    });
    expect(signed.statusCode).toBe(200);

    const install = await newJob({ type: 'installation', diagnosticVisit: false });
    const otherCustomerJob = await newJob({}, await t.customer());
    const patch = (jobId: string) =>
      t.app.inject({
        method: 'PATCH',
        url: `${team}/estimates/${quote.id}`,
        headers: dispatcher.headers,
        payload: { jobId },
      });
    const wrong = await patch(otherCustomerJob.id);
    expect(wrong.statusCode).toBe(400);
    const linked = await patch(install.id);
    expect(linked.statusCode).toBe(200);
    expect(linked.json()).toMatchObject({ jobId: install.id, locked: true, status: 'approved' });
    expect((await patch((await newJob()).id)).statusCode).toBe(409);

    await completeJob(t.db, install.id);
    const invoice = await invoiceRow(
      (await createInvoiceForCompletedJob(t.db, install.id, null))!.invoiceId,
    );
    expect(invoice).toMatchObject({
      estimateId: quote.id,
      itemsCents: 32500,
      feesCents: 0,
      totalCents: 32500 + 2275,
    });
  });

  it('never bills a sent estimate that was not signed', async () => {
    const job = await newJob({ diagnosticVisit: false });
    await sendEstimate(job.id, [['CAP-DUAL']]);
    await completeJob(t.db, job.id);
    expect(await createInvoiceForCompletedJob(t.db, job.id, null)).toBeNull();
  });

  it('is idempotent per job, and needs the job completed', async () => {
    const job = await newJob();
    await expect(createInvoiceForCompletedJob(t.db, job.id, null)).rejects.toThrow(
      /Complete the job/,
    );
    await completeJob(t.db, job.id);
    const [a, b] = await Promise.all([
      createInvoiceForCompletedJob(t.db, job.id, null),
      createInvoiceForCompletedJob(t.db, job.id, null),
    ]);
    expect(a!.invoiceId).toBe(b!.invoiceId);
    expect(await createInvoiceForCompletedJob(t.db, job.id, null)).toEqual(a);
    expect(await t.db.select().from(invoices)).toHaveLength(1);
    expect(onInvoiceIssued).toHaveBeenCalledTimes(1);
  });

  it('works inside the caller’s transaction (jobs module completes the job and invoices it atomically)', async () => {
    const job = await newJob();
    const result = await t.db.transaction(async (tx) => {
      await completeJob(tx, job.id);
      return createInvoiceForCompletedJob(tx, job.id, tech.id);
    });
    expect((await invoiceRow(result!.invoiceId)).totalCents).toBe(10593);
  });

  it('keeps the invoice when another module’s hook fails, and records it', async () => {
    vi.mocked(onInvoiceIssued).mockRejectedValueOnce(new Error('stripe down'));
    const { result } = await completedInvoice();
    expect((await invoiceRow(result!.invoiceId)).status).toBe('open');
    const failures = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'invoice.hook_failed'));
    expect(failures[0]!.metadata).toMatchObject({ hook: 'onInvoiceIssued', error: 'stripe down' });
    expect(vi.mocked(notify).mock.calls.some((c) => c[1].key === 'invoice_sent')).toBe(true);
  });
});

describe('invoice routes', () => {
  it('creates from a job for the office (201), returns the existing one after (200)', async () => {
    const job = await newJob();
    await completeJob(t.db, job.id);
    const url = `${team}/invoices/from-job/${job.id}`;
    expect((await call(tech, 'POST', url)).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'POST', url })).statusCode).toBe(401);
    const bad = await call(dispatcher, 'POST', url, { overrides: { waiveDiagnosticFee: true } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.fields).toHaveProperty('reason');

    const first = await call(dispatcher, 'POST', url);
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({
      created: true,
      invoice: { status: 'open', totalCents: 10593 },
    });
    const second = await call(dispatcher, 'POST', url);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({
      created: false,
      invoice: { id: first.json().invoice.id },
    });
    expect(
      (
        await call(
          dispatcher,
          'POST',
          `${team}/invoices/from-job/00000000-0000-4000-8000-000000000000`,
        )
      ).statusCode,
    ).toBe(404);
  });

  it('returns null when nothing is billable', async () => {
    const job = await newJob({ diagnosticVisit: false });
    await completeJob(t.db, job.id);
    const res = await call(dispatcher, 'POST', `${team}/invoices/from-job/${job.id}`);
    expect(res.json()).toEqual({ invoice: null, created: false });
  });

  it('shows costs and margins only to the owner, internal data only to staff', async () => {
    const { result } = await completedInvoice();
    const id = result!.invoiceId;
    const asOwner: InvoiceDto = (await call(owner, 'GET', `${team}/invoices/${id}`)).json();
    expect(asOwner).toMatchObject({
      costCents: 3500,
      marginCents: 25000,
      numberLabel: expect.stringMatching(/^INV-\d+$/),
    });
    expect(asOwner.lines[0]!.unitCostCents).toBe(3500);
    expect(asOwner.pricingContext).toMatchObject({
      diagnosticVisit: true,
      workApprovedAndCompleted: true,
    });
    const asDispatcher: InvoiceDto = (
      await call(dispatcher, 'GET', `${team}/invoices/${id}`)
    ).json();
    const keys = allKeys(asDispatcher);
    for (const k of ['costCents', 'marginCents', 'unitCostCents']) expect(keys.has(k)).toBe(false);
    expect(asDispatcher.internalNotes).toBeNull();
  });

  it('lets technicians see invoices of their own jobs only', async () => {
    const { result } = await completedInvoice();
    expect((await call(tech, 'GET', `${team}/invoices/${result!.invoiceId}`)).statusCode).toBe(200);
    expect((await call(otherTech, 'GET', `${team}/invoices/${result!.invoiceId}`)).statusCode).toBe(
      404,
    );
    expect((await call(otherTech, 'GET', `${team}/invoices`)).json().items).toHaveLength(0);
    expect((await call(tech, 'GET', `${team}/invoices`)).json().items).toHaveLength(1);
    const tooMuch = (await call(tech, 'GET', `${team}/invoices/${result!.invoiceId}`)).json();
    expect(allKeys(tooMuch).has('costCents')).toBe(false);
  });

  it('freezes lines once the invoice is issued (database trigger)', async () => {
    const { result } = await completedInvoice();
    const [line] = await linesOf(result!.invoiceId);
    await expect(
      t.db.update(invoiceLines).set({ amountCents: 1 }).where(eq(invoiceLines.id, line!.id)),
    ).rejects.toThrow();
    await expect(t.db.delete(invoiceLines).where(eq(invoiceLines.id, line!.id))).rejects.toThrow();
  });

  it('reprices drafts only, with the reason audited, then issues', async () => {
    const job = await newJob({ afterHours: true });
    await completeJob(t.db, job.id);
    const created = await call(dispatcher, 'POST', `${team}/invoices/from-job/${job.id}`, {
      issue: false,
    });
    const draft: InvoiceDto = created.json().invoice;
    expect(draft).toMatchObject({ status: 'draft', feesCents: 9900 + 17500 });
    expect(onInvoiceIssued).not.toHaveBeenCalled();

    const bad = await call(dispatcher, 'POST', `${team}/invoices/${draft.id}/reprice`, {
      overrides: {},
    });
    expect(bad.statusCode).toBe(400);
    const res = await call(dispatcher, 'POST', `${team}/invoices/${draft.id}/reprice`, {
      overrides: { waiveAfterHoursFee: true },
      reason: 'Our technician arrived late',
    });
    expect(res.statusCode).toBe(200);
    const repriced: InvoiceDto = res.json();
    expect(repriced.feesCents).toBe(9900);
    expect(repriced.appliedRules.map((r) => r.code)).toEqual([
      'diagnostic_fee_charged',
      'after_hours_fee_waived_override',
    ]);
    expect(repriced.lines).toHaveLength(1);
    const audit = await t.db.select().from(auditLog).where(eq(auditLog.action, 'invoice.repriced'));
    expect(audit[0]!.metadata).toMatchObject({
      reason: 'Our technician arrived late',
      beforeCents: 9900 + 17500 + 693,
      afterCents: 10593,
    });

    const issued = await call(dispatcher, 'POST', `${team}/invoices/${draft.id}/issue`);
    expect(issued.json()).toMatchObject({ status: 'open', totalCents: 10593 });
    expect(onInvoiceIssued).toHaveBeenCalledTimes(1);
    expect((await call(dispatcher, 'POST', `${team}/invoices/${draft.id}/issue`)).statusCode).toBe(
      409,
    );
    const again = await call(dispatcher, 'POST', `${team}/invoices/${draft.id}/reprice`, {
      overrides: { waiveDiagnosticFee: true },
      reason: 'Goodwill',
    });
    expect(again.statusCode).toBe(409);
  });

  it('keeps a fully discounted invoice as a draft, and marks it paid when issued', async () => {
    const job = await newJob();
    const estimate = await sendEstimate(job.id, [['CAP-DUAL']]);
    // A warranty repair: the office discounts the whole part (before sending; drafts only).
    const draftEstimate: EstimateDto = (
      await call(owner, 'POST', `${team}/estimates/${estimate.id}/duplicate`)
    ).json();
    await call(
      owner,
      'POST',
      `${team}/estimates/${draftEstimate.id}/options/${draftEstimate.options[0]!.id}/lines`,
      {
        kind: 'discount',
        description: 'Warranty',
        unitPriceCents: 28500,
        taxable: true,
      },
    );
    await call(owner, 'POST', `${team}/estimates/${estimate.id}/void`, {});
    const sent: EstimateDto = (
      await call(owner, 'POST', `${team}/estimates/${draftEstimate.id}/send`)
    ).json();
    await signOption(sent, 0);
    await completeJob(t.db, job.id);

    const result = await createInvoiceForCompletedJob(t.db, job.id, null);
    const draft = await invoiceRow(result!.invoiceId);
    expect(draft).toMatchObject({ status: 'draft', totalCents: 0, discountCents: 28500 });
    expect(onInvoiceIssued).not.toHaveBeenCalled();
    const issued = await call(dispatcher, 'POST', `${team}/invoices/${draft.id}/issue`);
    expect(issued.json()).toMatchObject({ status: 'paid', balanceCents: 0 });
    expect(onInvoiceIssued).not.toHaveBeenCalled();
  });

  it('bills nothing when the office waives the only fee', async () => {
    const job = await newJob();
    await completeJob(t.db, job.id);
    const res = await call(dispatcher, 'POST', `${team}/invoices/from-job/${job.id}`, {
      overrides: { waiveDiagnosticFee: true },
      reason: 'Warranty callback',
    });
    expect(res.json()).toEqual({ invoice: null, created: false });
  });

  it('voids only for the owner, only without money held, and allows a fresh invoice after', async () => {
    const { job, result } = await completedInvoice();
    const id = result!.invoiceId;
    const url = `${team}/invoices/${id}/void`;
    expect((await call(dispatcher, 'POST', url, { reason: 'Wrong job' })).statusCode).toBe(403);
    expect((await call(owner, 'POST', url, {})).statusCode).toBe(400);

    const paymentId = await addPayment(t.db, {
      invoiceId: id,
      customerId: customer.id,
      amountCents: 5000,
    });
    expect((await call(owner, 'POST', url, { reason: 'Wrong job' })).statusCode).toBe(409);
    const { payments } = await import('../../db/schema');
    await t.db
      .update(payments)
      .set({ status: 'refunded', refundedCents: 5000 })
      .where(eq(payments.id, paymentId));

    const voided = await call(owner, 'POST', url, { reason: 'Wrong job' });
    expect(voided.statusCode).toBe(200);
    expect(voided.json()).toMatchObject({
      status: 'void',
      voidReason: 'Wrong job',
      balanceCents: 0,
    });
    expect((await call(owner, 'POST', url, { reason: 'Again' })).statusCode).toBe(409);

    const fresh = await createInvoiceForCompletedJob(t.db, job.id, null);
    expect(fresh!.invoiceId).not.toBe(id);
  });

  it('sends the invoice again', async () => {
    const { result } = await completedInvoice();
    vi.mocked(notify).mockClear();
    const res = await call(dispatcher, 'POST', `${team}/invoices/${result!.invoiceId}/send`);
    expect(res.statusCode).toBe(200);
    expect(res.json().lastSentAt).not.toBeNull();
    expect(vi.mocked(notify).mock.calls[0]![1].key).toBe('invoice_sent');
    expect(
      (await call(tech, 'POST', `${team}/invoices/${result!.invoiceId}/send`)).statusCode,
    ).toBe(403);
  });

  it('lists with filters: unpaid, status, customer, number search and dates', async () => {
    const a = (await completedInvoice()).result!.invoiceId;
    const b = (await completedInvoice()).result!.invoiceId;
    await addPayment(t.db, { invoiceId: b, customerId: customer.id, amountCents: 30495 });
    await recalculateInvoicePaymentStatus(t.db, b);
    const ids = (q: string) =>
      call(dispatcher, 'GET', `${team}/invoices${q}`).then((r) =>
        r.json().items.map((i: { id: string }) => i.id),
      );
    expect(await ids('')).toEqual([b, a]);
    expect(await ids('?unpaid=true')).toEqual([a]);
    expect(await ids('?status=paid')).toEqual([b]);
    expect(await ids(`?customerId=${customer.id}&limit=1`)).toEqual([b]);
    const number = (await invoiceRow(a)).number;
    expect(await ids(`?q=INV-${number}`)).toEqual([a]);
    expect(await ids('?from=2000-01-01&to=2000-01-31')).toEqual([]);
    expect((await call(dispatcher, 'GET', `${team}/invoices?status=nope`)).statusCode).toBe(400);
  });

  it('prints black-and-white PDFs in English and Spanish', async () => {
    const { result } = await completedInvoice();
    for (const lang of ['en', 'es']) {
      const res = await call(
        dispatcher,
        'GET',
        `${team}/invoices/${result!.invoiceId}/pdf?lang=${lang}`,
      );
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
      expect(res.rawPayload.length).toBeGreaterThan(1500);
    }
  });
});

describe('recalculateInvoicePaymentStatus', () => {
  it('moves between open, partially paid and paid from the payments table, net of refunds', async () => {
    const { result } = await completedInvoice();
    const id = result!.invoiceId;
    const total = (await invoiceRow(id)).totalCents;

    const p1 = await addPayment(t.db, {
      invoiceId: id,
      customerId: customer.id,
      amountCents: 10000,
    });
    await addPayment(t.db, {
      invoiceId: id,
      customerId: customer.id,
      amountCents: 99999,
      status: 'failed',
    });
    await recalculateInvoicePaymentStatus(t.db, id);
    expect(await invoiceRow(id)).toMatchObject({
      status: 'partially_paid',
      amountPaidCents: 10000,
      paidAt: null,
    });

    // The last payment's time, after the first one (created now): the top of the next hour.
    const paidAt = new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + 3_600_000);
    await addPayment(t.db, {
      invoiceId: id,
      customerId: customer.id,
      amountCents: total - 10000,
      method: 'cash',
      receivedAt: paidAt,
    });
    await recalculateInvoicePaymentStatus(t.db, id);
    const paid = await invoiceRow(id);
    expect(paid).toMatchObject({ status: 'paid', amountPaidCents: total });
    expect(paid.paidAt!.toISOString()).toBe(paidAt.toISOString());

    const { payments } = await import('../../db/schema');
    await t.db
      .update(payments)
      .set({ refundedCents: 10000, status: 'refunded' })
      .where(eq(payments.id, p1));
    await recalculateInvoicePaymentStatus(t.db, id);
    expect(await invoiceRow(id)).toMatchObject({
      status: 'partially_paid',
      amountPaidCents: total - 10000,
      paidAt: null,
    });
  });

  it('never touches void invoices', async () => {
    const { result } = await completedInvoice();
    const id = result!.invoiceId;
    await call(owner, 'POST', `${team}/invoices/${id}/void`, { reason: 'Duplicate' });
    await addPayment(t.db, { invoiceId: id, customerId: customer.id, amountCents: 100 });
    await recalculateInvoicePaymentStatus(t.db, id);
    expect(await invoiceRow(id)).toMatchObject({ status: 'void', amountPaidCents: 0 });
    await recalculateInvoicePaymentStatus(t.db, '00000000-0000-4000-8000-000000000000');
  });
});

describe('client app invoices', () => {
  it('shows the customer their own invoices without costs, never drafts, 404 for others', async () => {
    const issued = (await completedInvoice()).result!.invoiceId;
    const draftJob = await newJob();
    await completeJob(t.db, draftJob.id);
    const draft = (
      await call(dispatcher, 'POST', `${team}/invoices/from-job/${draftJob.id}`, { issue: false })
    ).json().invoice.id;

    const me = await t.portalUser(customer.id);
    const list = await t.app.inject({
      method: 'GET',
      url: '/api/v1/portal/invoices',
      headers: me.headers,
    });
    expect(list.json().items.map((i: { id: string }) => i.id)).toEqual([issued]);
    const one = await t.app.inject({
      method: 'GET',
      url: `/api/v1/portal/invoices/${issued}`,
      headers: me.headers,
    });
    expect(one.statusCode).toBe(200);
    const keys = allKeys(one.json());
    for (const k of [
      'costCents',
      'marginCents',
      'unitCostCents',
      'internalNotes',
      'pricingContext',
    ])
      expect(keys.has(k)).toBe(false);
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: `/api/v1/portal/invoices/${draft}`,
          headers: me.headers,
        })
      ).statusCode,
    ).toBe(404);

    const pdf = await t.app.inject({
      method: 'GET',
      url: `/api/v1/portal/invoices/${issued}/pdf`,
      headers: me.headers,
    });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');

    const stranger = await t.portalUser((await t.customer()).id);
    for (const url of [
      `/api/v1/portal/invoices/${issued}`,
      `/api/v1/portal/invoices/${issued}/pdf`,
    ]) {
      expect(
        (await t.app.inject({ method: 'GET', url, headers: stranger.headers })).statusCode,
      ).toBe(404);
    }
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: '/api/v1/portal/invoices',
          headers: stranger.headers,
        })
      ).json().items,
    ).toEqual([]);
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/portal/invoices' })).statusCode).toBe(
      401,
    );
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: '/api/v1/portal/invoices',
          headers: owner.headers,
        })
      ).statusCode,
    ).toBe(401);
  });
});
