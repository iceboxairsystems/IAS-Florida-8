import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { EstimateDto, EstimateSummaryDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { estimates } from '../../db/schema';
import { seedPriceBook } from '../pricebook/seed';
import { notify } from '../notifications/service';
import { expireEstimates } from './service';
import { allKeys, createJob, createMembership } from './testing';

vi.mock('../notifications/service', async (importOriginal) =>
  (await import('./testing')).mockNotifications(await importOriginal<object>()),
);

let t: TestContext;
let owner: TestActor;
let dispatcher: TestActor;
let tech: TestActor;
let otherTech: TestActor;
let customer: { id: string; propertyId: string };
let job: { id: string; number: number };
let items: Record<string, string>;

const base = '/api/v1/team/estimates';

beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => {
  await t.reset();
  vi.mocked(notify).mockClear();
  owner = await t.staff('owner');
  dispatcher = await t.staff('dispatcher');
  tech = await t.staff('technician');
  otherTech = await t.staff('technician');
  customer = await t.customer({ language: 'es' });
  job = await createJob(t.db, { ...customer, customerId: customer.id, technicianIds: [tech.id] });
  await seedPriceBook(t.db);
  const { priceBookItems } = await import('../../db/schema');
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

async function call(
  actor: TestActor,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
) {
  return t.app.inject({
    method,
    url,
    headers: actor.headers,
    ...(payload !== undefined ? { payload } : {}),
  });
}

async function newEstimate(
  actor: TestActor = dispatcher,
  body: Record<string, unknown> = {},
): Promise<EstimateDto> {
  const res = await call(actor, 'POST', base, { jobId: job.id, title: 'Repair AC', ...body });
  expect(res.statusCode).toBe(201);
  return res.json();
}

async function addItem(
  estimate: EstimateDto,
  code: string,
  actor: TestActor = dispatcher,
  extra: Record<string, unknown> = {},
) {
  const option = estimate.options[0]!;
  const res = await call(actor, 'POST', `${base}/${estimate.id}/options/${option.id}/lines`, {
    priceBookItemId: items[code],
    ...extra,
  });
  expect(res.statusCode).toBe(201);
  return res.json() as EstimateDto;
}

describe('creating estimates', () => {
  it('creates a draft for a job with one option named in the customer language', async () => {
    const estimate = await newEstimate();
    expect(estimate).toMatchObject({
      status: 'draft',
      jobId: job.id,
      jobNumber: job.number,
      locked: false,
      canSign: false,
    });
    expect(estimate.numberLabel).toMatch(/^E-\d+$/);
    expect(estimate.customer.id).toBe(customer.id);
    expect(estimate.property.id).toBe(customer.propertyId);
    expect(estimate.options.map((o) => o.name)).toEqual(['Opción 1']);
  });

  it('validates input and requires sign-in', async () => {
    const bad = await call(dispatcher, 'POST', base, { title: '' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.fields).toHaveProperty('title');
    expect(
      (await t.app.inject({ method: 'POST', url: base, payload: { jobId: job.id, title: 'x' } }))
        .statusCode,
    ).toBe(401);
    const other = await t.customer();
    const mismatch = await call(dispatcher, 'POST', base, {
      jobId: job.id,
      customerId: other.id,
      title: 'x',
    });
    expect(mismatch.statusCode).toBe(400);
    const wrongProperty = await call(dispatcher, 'POST', base, {
      customerId: customer.id,
      propertyId: other.propertyId,
      title: 'x',
    });
    expect(wrongProperty.statusCode).toBe(400);
  });

  it('lets technicians create estimates only for their own jobs', async () => {
    expect((await newEstimate(tech)).jobId).toBe(job.id);
    const notMine = await call(otherTech, 'POST', base, { jobId: job.id, title: 'x' });
    expect(notMine.statusCode).toBe(400);
    const noJob = await call(tech, 'POST', base, {
      customerId: customer.id,
      propertyId: customer.propertyId,
      title: 'x',
    });
    expect(noJob.statusCode).toBe(400);
  });

  it('hides other jobs’ estimates from technicians (404) and lists only theirs', async () => {
    const estimate = await newEstimate();
    expect((await call(tech, 'GET', `${base}/${estimate.id}`)).statusCode).toBe(200);
    expect((await call(otherTech, 'GET', `${base}/${estimate.id}`)).statusCode).toBe(404);
    expect((await call(otherTech, 'GET', base)).json().items).toHaveLength(0);
    expect((await call(tech, 'GET', base)).json().items).toHaveLength(1);
  });
});

describe('options and lines', () => {
  it('copies name (in the customer language), price, cost, tax and discount eligibility from the price book', async () => {
    let estimate = await newEstimate();
    estimate = await addItem(estimate, 'CAP-DUAL');
    estimate = await addItem(estimate, 'LABOR-HR', dispatcher, { quantity: 1.5 });
    const [cap, labor] = estimate.options[0]!.lines;
    expect(cap).toMatchObject({
      description: 'Cambio de capacitor doble (hasta 45/5 µF)',
      kind: 'service',
      unitPriceCents: 28500,
      amountCents: 28500,
      taxable: true,
      memberDiscountEligible: true,
    });
    expect(labor).toMatchObject({ kind: 'labor', quantity: 1.5, amountCents: 18750 });
    // Dispatchers never see costs.
    expect(allKeys(estimate).has('unitCostCents')).toBe(false);
    expect(allKeys(estimate).has('costCents')).toBe(false);
    // The owner sees costs and margins.
    const asOwner: EstimateDto = (await call(owner, 'GET', `${base}/${estimate.id}`)).json();
    expect(asOwner.options[0]!.lines[0]!.unitCostCents).toBe(3500);
    expect(asOwner.options[0]!.pricing.costCents).toBeNull(); // labor has no cost yet
  });

  it('adds custom lines, validates them, and only the owner can set a cost', async () => {
    const estimate = await newEstimate();
    const option = estimate.options[0]!;
    const url = `${base}/${estimate.id}/options/${option.id}/lines`;
    const invalid = await call(dispatcher, 'POST', url, { quantity: 1 });
    expect(invalid.statusCode).toBe(400);
    expect(Object.keys(invalid.json().error.fields)).toEqual(
      expect.arrayContaining(['description', 'unitPriceCents', 'kind']),
    );
    expect(
      (
        await call(dispatcher, 'POST', url, {
          kind: 'diagnostic_fee',
          description: 'x',
          unitPriceCents: 1,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await call(dispatcher, 'POST', url, {
          kind: 'material',
          description: 'x',
          unitPriceCents: 1,
          quantity: 1.234,
        })
      ).statusCode,
    ).toBe(400);

    await call(dispatcher, 'POST', url, {
      kind: 'material',
      description: 'Coil cleaner',
      unitPriceCents: 4000,
      unitCostCents: 999,
    });
    await call(owner, 'POST', url, {
      kind: 'material',
      description: 'Drain pan',
      unitPriceCents: 9000,
      unitCostCents: 3000,
      taxable: true,
    });
    const asOwner: EstimateDto = (await call(owner, 'GET', `${base}/${estimate.id}`)).json();
    expect(asOwner.options[0]!.lines.map((l) => l.unitCostCents)).toEqual([null, 3000]);

    const lineId = asOwner.options[0]!.lines[0]!.id;
    const patched = await call(dispatcher, 'PATCH', `${base}/${estimate.id}/lines/${lineId}`, {
      quantity: 2,
      unitCostCents: 5,
    });
    expect(patched.statusCode).toBe(200);
    const after: EstimateDto = (await call(owner, 'GET', `${base}/${estimate.id}`)).json();
    expect(after.options[0]!.lines[0]).toMatchObject({
      quantity: 2,
      amountCents: 8000,
      unitCostCents: null,
    });

    expect(
      (await call(dispatcher, 'DELETE', `${base}/${estimate.id}/lines/${lineId}`)).statusCode,
    ).toBe(200);
    expect(
      (await call(dispatcher, 'DELETE', `${base}/${estimate.id}/lines/${lineId}`)).statusCode,
    ).toBe(404);
  });

  it('keeps the diagnostic fee and membership plans off estimates', async () => {
    const estimate = await newEstimate();
    const url = `${base}/${estimate.id}/options/${estimate.options[0]!.id}/lines`;
    expect(
      (await call(dispatcher, 'POST', url, { priceBookItemId: items['DIAG-RES'] })).statusCode,
    ).toBe(409);
    expect(
      (await call(dispatcher, 'POST', url, { priceBookItemId: items['DEEP-FREEZE'] })).statusCode,
    ).toBe(409);
  });

  it('adds, duplicates, reorders, recommends and deletes options', async () => {
    let estimate = await newEstimate();
    estimate = await addItem(estimate, 'CAP-DUAL');
    const first = estimate.options[0]!;
    const added = await call(dispatcher, 'POST', `${base}/${estimate.id}/options`, {
      name: 'Replace system',
      recommended: true,
    });
    expect(added.statusCode).toBe(201);
    const dup = await call(
      dispatcher,
      'POST',
      `${base}/${estimate.id}/options/${first.id}/duplicate`,
    );
    estimate = dup.json();
    expect(estimate.options.map((o) => o.name)).toEqual([
      'Opción 1',
      'Replace system',
      'Opción 1 (copia)',
    ]);
    expect(estimate.options[2]!.lines).toHaveLength(1);
    expect(estimate.options.filter((o) => o.recommended).map((o) => o.name)).toEqual([
      'Replace system',
    ]);

    const ids = estimate.options.map((o) => o.id);
    const reordered = await call(dispatcher, 'POST', `${base}/${estimate.id}/options/reorder`, {
      ids: [ids[2], ids[0], ids[1]],
    });
    expect(reordered.json().options.map((o: { id: string }) => o.id)).toEqual([
      ids[2],
      ids[0],
      ids[1],
    ]);
    expect(
      (await call(dispatcher, 'POST', `${base}/${estimate.id}/options/reorder`, { ids: [ids[0]] }))
        .statusCode,
    ).toBe(400);

    const rec = await call(
      dispatcher,
      'POST',
      `${base}/${estimate.id}/options/${ids[0]}/recommend`,
    );
    expect(
      rec
        .json()
        .options.filter((o: { recommended: boolean }) => o.recommended)
        .map((o: { id: string }) => o.id),
    ).toEqual([ids[0]]);

    await call(dispatcher, 'DELETE', `${base}/${estimate.id}/options/${ids[1]}`);
    await call(dispatcher, 'DELETE', `${base}/${estimate.id}/options/${ids[2]}`);
    const last = await call(dispatcher, 'DELETE', `${base}/${estimate.id}/options/${ids[0]}`);
    expect(last.statusCode).toBe(409);
    const otherEstimate = await newEstimate();
    expect(
      (
        await call(dispatcher, 'PATCH', `${base}/${otherEstimate.id}/options/${ids[0]}`, {
          name: 'x',
        })
      ).statusCode,
    ).toBe(404);
  });
});

describe('pricing preview', () => {
  it('shows a non-member the diagnostic waived on approval, after-hours fee and tax', async () => {
    const afterHoursJob = await createJob(t.db, {
      customerId: customer.id,
      propertyId: customer.propertyId,
      afterHours: true,
    });
    let estimate = await newEstimate(dispatcher, { jobId: afterHoursJob.id });
    estimate = await addItem(estimate, 'CAP-DUAL');
    const pricing = estimate.options[0]!.pricing;
    expect(pricing.appliedRules.map((r) => r.code)).toEqual([
      'diagnostic_fee_waived_work_completed',
      'after_hours_fee_charged',
    ]);
    expect(pricing).toMatchObject({
      itemsCents: 28500,
      feesCents: 17500,
      taxCents: 1995,
      totalCents: 28500 + 17500 + 1995,
    });
    expect(pricing.automaticLines).toEqual([
      {
        kind: 'after_hours_fee',
        description: 'After-hours service',
        amountCents: 17500,
        taxable: false,
      },
    ]);
  });

  it('applies the Deep Freeze discount and the member diagnostic waiver', async () => {
    await createMembership(t.db, customer.id);
    let estimate = await newEstimate();
    estimate = await addItem(estimate, 'CAP-DUAL');
    const pricing = estimate.options[0]!.pricing;
    expect(pricing.appliedRules.map((r) => r.code)).toEqual([
      'diagnostic_fee_waived_member',
      'member_discount_applied',
    ]);
    expect(pricing.discountCents).toBe(2850);
    expect(pricing.totalCents).toBe(25650 + 1796);
  });

  it('lists each estimate with the same total as the estimate itself (member discount and after-hours fee included)', async () => {
    // The E-1003 case: a Deep Freeze member, a visit booked after hours, one $285 item. The lines add up
    // to $285 but the estimate shows $285 + $175 fee - $28.50 member discount (+ tax): lists must too.
    await createMembership(t.db, customer.id);
    const afterHoursJob = await createJob(t.db, {
      customerId: customer.id,
      propertyId: customer.propertyId,
      afterHours: true,
    });
    let estimate = await newEstimate(dispatcher, { jobId: afterHoursJob.id });
    estimate = await addItem(estimate, 'CAP-DUAL');
    const second = (
      await call(dispatcher, 'POST', `${base}/${estimate.id}/options`, { name: 'Option 2' })
    ).json() as EstimateDto;
    const option2 = second.options.find((o) => o.name === 'Option 2')!;
    expect(
      (
        await call(dispatcher, 'POST', `${base}/${estimate.id}/options/${option2.id}/lines`, {
          priceBookItemId: items['CAP-DUAL'],
          quantity: 2,
        })
      ).statusCode,
    ).toBe(201);
    const detail = (await call(dispatcher, 'GET', `${base}/${estimate.id}`)).json() as EstimateDto;
    const shown = detail.options.map((o) => o.pricing.totalCents).sort((a, b) => a - b);
    expect(detail.options[0]!.pricing.appliedRules.map((r) => r.code)).toEqual(
      expect.arrayContaining(['after_hours_fee_charged', 'member_discount_applied']),
    );

    const listed = (await call(dispatcher, 'GET', `${base}?jobId=${afterHoursJob.id}`)).json()
      .items as EstimateSummaryDto[];
    const row = listed.find((e) => e.id === estimate.id)!;
    expect(row.minTotalCents).toBe(shown[0]);
    expect(row.maxTotalCents).toBe(shown[1]);
    // The subtotal stays what it says: the lines only.
    expect(row.minSubtotalCents).toBe(28500);
    expect(row.minTotalCents).not.toBe(row.minSubtotalCents);

    // The customer's own list (Billing) shows the same totals once the estimate is sent.
    expect((await call(dispatcher, 'POST', `${base}/${estimate.id}/send`)).statusCode).toBe(200);
    const maria = await t.portalUser(customer.id);
    const portalRow = (
      (
        await t.app.inject({
          method: 'GET',
          url: '/api/v1/portal/estimates',
          headers: maria.headers,
        })
      ).json().items as EstimateSummaryDto[]
    ).find((e) => e.id === estimate.id)!;
    expect([portalRow.minTotalCents, portalRow.maxTotalCents]).toEqual(shown);
  });

  it('adds no automatic charges for commercial customers', async () => {
    const business = await t.customer({ type: 'commercial', displayName: 'Brickell Tower LLC' });
    const commercialJob = await createJob(t.db, {
      customerId: business.id,
      propertyId: business.propertyId,
      afterHours: true,
    });
    let estimate = await newEstimate(dispatcher, { jobId: commercialJob.id });
    estimate = await addItem(estimate, 'CAP-DUAL');
    expect(estimate.options[0]!.pricing).toMatchObject({
      feesCents: 0,
      discountCents: 0,
      totalCents: 30495,
    });
    expect(estimate.options[0]!.pricing.appliedRules.map((r) => r.code)).toEqual([
      'commercial_agreement_pricing',
    ]);
  });

  it('shows costs and margins to the owner only', async () => {
    let estimate = await newEstimate();
    estimate = await addItem(estimate, 'CAP-DUAL');
    const asOwner: EstimateDto = (await call(owner, 'GET', `${base}/${estimate.id}`)).json();
    expect(asOwner.options[0]!.pricing).toMatchObject({ costCents: 3500, marginCents: 25000 });
    expect('costCents' in estimate.options[0]!.pricing).toBe(false);
    expect(asOwner.internalNotes).toBeNull();
  });
});

describe('sending, editing rules, voiding and expiry', () => {
  it('sends: status sent, valid for 30 days, estimate_sent with a link to the client app', async () => {
    let estimate = await newEstimate(tech);
    estimate = await addItem(estimate, 'CAP-DUAL', tech);
    const before = Date.now();
    const res = await call(tech, 'POST', `${base}/${estimate.id}/send`);
    expect(res.statusCode).toBe(200);
    const sent: EstimateDto = res.json();
    expect(sent.status).toBe('sent');
    expect(sent.canSign).toBe(true);
    const validDays = (new Date(sent.validUntil!).getTime() - before) / 86_400_000;
    expect(validDays).toBeGreaterThan(29.99);
    expect(validDays).toBeLessThan(30.01);
    expect(notify).toHaveBeenCalledTimes(1);
    const input = vi.mocked(notify).mock.calls[0]![1];
    expect(input).toMatchObject({
      key: 'estimate_sent',
      customerId: customer.id,
      related: { type: 'estimate', id: estimate.id },
    });
    expect(input.vars).toEqual({
      customerName: expect.stringMatching(/^Customer \d+$/),
      estimateNumber: estimate.numberLabel,
      title: 'Repair AC',
      amount: '$304.95',
      validUntil: expect.stringMatching(/de 20\d\d$/),
      link: `${t.config.PUBLIC_CLIENT_APP_URL}/estimates/${estimate.id}`,
    });
    expect(JSON.stringify(input)).not.toMatch(/cost/i);

    // Sending again re-sends the message without restarting the validity period.
    const again: EstimateDto = (await call(tech, 'POST', `${base}/${estimate.id}/send`)).json();
    expect(again.validUntil).toBe(sent.validUntil);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('refuses to send options without items', async () => {
    const estimate = await newEstimate();
    const res = await call(dispatcher, 'POST', `${base}/${estimate.id}/send`);
    expect(res.statusCode).toBe(409);
    expect(notify).not.toHaveBeenCalled();
  });

  it('allows edits on drafts only (internal notes any time)', async () => {
    let estimate = await newEstimate();
    estimate = await addItem(estimate, 'CAP-DUAL');
    expect(
      (await call(dispatcher, 'PATCH', `${base}/${estimate.id}`, { title: 'New title' })).json()
        .title,
    ).toBe('New title');
    await call(dispatcher, 'POST', `${base}/${estimate.id}/send`);
    expect(
      (await call(dispatcher, 'PATCH', `${base}/${estimate.id}`, { title: 'Again' })).statusCode,
    ).toBe(409);
    const notes = await call(dispatcher, 'PATCH', `${base}/${estimate.id}`, {
      internalNotes: 'Customer wants Friday',
    });
    expect(notes.statusCode).toBe(200);
    expect(notes.json().internalNotes).toBe('Customer wants Friday');
    const option = estimate.options[0]!;
    expect(
      (
        await call(dispatcher, 'POST', `${base}/${estimate.id}/options/${option.id}/lines`, {
          priceBookItemId: items['CAP-DUAL'],
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (await call(dispatcher, 'POST', `${base}/${estimate.id}/options`, { name: 'x' })).statusCode,
    ).toBe(409);
  });

  it('voids and declines unsigned estimates', async () => {
    let estimate = await newEstimate();
    estimate = await addItem(estimate, 'CAP-DUAL');
    await call(dispatcher, 'POST', `${base}/${estimate.id}/send`);
    const declined = await call(dispatcher, 'POST', `${base}/${estimate.id}/decline`, {
      reason: 'Too expensive',
    });
    expect(declined.json()).toMatchObject({ status: 'declined', declineReason: 'Too expensive' });
    const voided = await call(dispatcher, 'POST', `${base}/${estimate.id}/void`, {});
    expect(voided.json().status).toBe('void');
    expect((await call(dispatcher, 'POST', `${base}/${estimate.id}/void`, {})).statusCode).toBe(
      409,
    );
    expect((await call(dispatcher, 'POST', `${base}/${estimate.id}/send`)).statusCode).toBe(409);
  });

  it('duplicates an estimate into a new draft with the same options and lines', async () => {
    let estimate = await newEstimate();
    estimate = await addItem(estimate, 'CAP-DUAL');
    await call(dispatcher, 'POST', `${base}/${estimate.id}/void`, {});
    const copy = await call(dispatcher, 'POST', `${base}/${estimate.id}/duplicate`);
    expect(copy.statusCode).toBe(201);
    expect(copy.json()).toMatchObject({ status: 'draft', title: 'Repair AC', jobId: job.id });
    expect(copy.json().options[0].lines[0].description).toBe(
      estimate.options[0]!.lines[0]!.description,
    );
    expect(copy.json().id).not.toBe(estimate.id);
  });

  it('expires sent estimates after their validity (shown at once, saved by the worker task)', async () => {
    let estimate = await newEstimate();
    estimate = await addItem(estimate, 'CAP-DUAL');
    await call(dispatcher, 'POST', `${base}/${estimate.id}/send`);
    await t.db
      .update(estimates)
      .set({ validUntil: new Date(Date.now() - 1000) })
      .where(eq(estimates.id, estimate.id));
    const shown: EstimateDto = (await call(dispatcher, 'GET', `${base}/${estimate.id}`)).json();
    expect(shown.status).toBe('expired');
    expect(shown.canSign).toBe(false);
    expect((await call(dispatcher, 'GET', `${base}?status=expired`)).json().items).toHaveLength(1);
    expect((await call(dispatcher, 'GET', `${base}?status=sent`)).json().items).toHaveLength(0);

    expect(await expireEstimates(t.db)).toBe(1);
    expect(await expireEstimates(t.db)).toBe(0);
    const [row] = await t.db.select().from(estimates).where(eq(estimates.id, estimate.id));
    expect(row!.status).toBe('expired');
  });

  it('lists with filters, search and a cursor', async () => {
    for (let i = 0; i < 3; i++) await newEstimate(dispatcher, { title: `Estimate ${i}` });
    const other = await t.customer({ displayName: 'Zoe Martinez' });
    await call(dispatcher, 'POST', base, {
      customerId: other.id,
      propertyId: other.propertyId,
      title: 'Mini split',
    });
    const page = await call(dispatcher, 'GET', `${base}?limit=2`);
    expect(page.json().items).toHaveLength(2);
    const next = await call(dispatcher, 'GET', `${base}?limit=2&cursor=${page.json().nextCursor}`);
    expect(next.json().items).toHaveLength(2);
    expect(next.json().nextCursor).toBeNull();
    expect(
      (await call(dispatcher, 'GET', `${base}?customerId=${other.id}`)).json().items,
    ).toHaveLength(1);
    expect((await call(dispatcher, 'GET', `${base}?q=zoe`)).json().items[0].title).toBe(
      'Mini split',
    );
    const byNumber = await call(dispatcher, 'GET', `${base}?q=E-${page.json().items[0].number}`);
    expect(byNumber.json().items).toHaveLength(1);
    expect((await call(dispatcher, 'GET', `${base}?status=bogus`)).statusCode).toBe(400);
  });

  it('renders the estimate PDF in the customer language, or the one asked for', async () => {
    let estimate = await newEstimate();
    estimate = await addItem(estimate, 'CAP-DUAL');
    for (const query of ['', '?lang=en']) {
      const res = await call(dispatcher, 'GET', `${base}/${estimate.id}/pdf${query}`);
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['cache-control']).toContain('no-store');
      expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
      expect(res.rawPayload.length).toBeGreaterThan(1500);
    }
    expect((await call(otherTech, 'GET', `${base}/${estimate.id}/pdf`)).statusCode).toBe(404);
  });
});
