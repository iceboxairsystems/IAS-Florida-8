import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CustomerHistoryEntryDto, Page } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import {
  insertEstimate,
  insertInvoice,
  insertJob,
  insertMembership,
  insertPayment,
  insertServiceRequest,
} from './test-fixtures';

let t: TestContext;
let dispatcher: TestActor;
let technician: TestActor;

beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => {
  await t.reset();
  dispatcher = await t.staff('dispatcher');
  technician = await t.staff('technician');
});
afterAll(async () => t.close());

const get = (url: string, actor?: TestActor) =>
  t.app.inject({
    method: 'GET',
    url: `/api/v1/team${url}`,
    ...(actor ? { headers: actor.headers } : {}),
  });

const at = (day: number) => new Date(Date.UTC(2026, 0, day, 15, 0, 0));

async function seedHistory() {
  const { id: customerId, propertyId } = await t.customer();
  const other = await t.customer();
  const job = await insertJob(t.db, customerId, propertyId, {
    completedAt: at(10),
    summary: 'No cooling',
  });
  const estimate = await insertEstimate(t.db, customerId, propertyId, {
    sentAt: at(11),
    jobId: job.id,
  });
  const invoice = await insertInvoice(t.db, customerId, {
    issuedAt: at(12),
    jobId: job.id,
    totalCents: 30000,
    amountPaidCents: 10000,
    status: 'partially_paid',
  });
  const payment = await insertPayment(t.db, customerId, {
    receivedAt: at(13),
    invoiceId: invoice.id,
    amountCents: 10000,
  });
  const membership = await insertMembership(t.db, customerId, { startedAt: at(14) });
  const request = await insertServiceRequest(t.db, customerId, { createdAt: at(15), propertyId });
  // Same timestamp as the job: ordering falls back to kind, then id.
  const sameTime = await insertServiceRequest(t.db, customerId, { createdAt: at(10) });
  // Another customer's records never appear.
  await insertJob(t.db, other.id, other.propertyId, { completedAt: at(20) });
  return { customerId, job, estimate, invoice, payment, membership, request, sameTime };
}

describe('GET /team/customers/:id/history', () => {
  it('merges every kind of record into one newest-first timeline', async () => {
    const s = await seedHistory();
    const res = await get(`/customers/${s.customerId}/history`, dispatcher);
    expect(res.statusCode).toBe(200);
    const page: Page<CustomerHistoryEntryDto> = res.json();
    expect(page.items.map((e) => [e.kind, e.id])).toEqual([
      ['service_request', s.request.id],
      ['membership', s.membership.id],
      ['payment', s.payment.id],
      ['invoice', s.invoice.id],
      ['estimate', s.estimate.id],
      ['job', s.job.id],
      ['service_request', s.sameTime.id],
    ]);
    expect(page.nextCursor).toBeNull();
    const invoice = page.items.find((e) => e.kind === 'invoice');
    expect(invoice).toMatchObject({
      number: s.invoice.number,
      totalCents: 30000,
      balanceCents: 20000,
    });
    const payment = page.items.find((e) => e.kind === 'payment');
    expect(payment).toMatchObject({
      invoiceNumber: s.invoice.number,
      amountCents: 10000,
      method: 'card',
    });
    expect(page.items[0]!.at).toBe(at(15).toISOString());
    expect(res.body).not.toContain('internalNotes');
    expect(res.body).not.toContain('costCents');
  });

  it('pages with a cursor and filters by kind', async () => {
    const s = await seedHistory();
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const qs: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const page = (
        await get(`/customers/${s.customerId}/history?limit=2${qs}`, dispatcher)
      ).json() as Page<CustomerHistoryEntryDto>;
      expect(page.items.length).toBeLessThanOrEqual(2);
      ids.push(...page.items.map((e) => e.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(ids).toEqual([
      s.request.id,
      s.membership.id,
      s.payment.id,
      s.invoice.id,
      s.estimate.id,
      s.job.id,
      s.sameTime.id,
    ]);

    const money = (
      await get(`/customers/${s.customerId}/history?kinds=invoice,payment`, dispatcher)
    ).json();
    expect(money.items.map((e: CustomerHistoryEntryDto) => e.kind)).toEqual(['payment', 'invoice']);
  });

  it('validates the query and checks access', async () => {
    const { id } = await t.customer();
    expect((await get(`/customers/${id}/history?kinds=tweets`, dispatcher)).statusCode).toBe(400);
    expect((await get(`/customers/${id}/history?cursor=xyz`, dispatcher)).statusCode).toBe(400);
    expect((await get(`/customers/${id}/history`)).statusCode).toBe(401);
    expect((await get(`/customers/${id}/history`, technician)).statusCode).toBe(403);
    expect(
      (await get('/customers/00000000-0000-4000-8000-000000000000/history', dispatcher)).statusCode,
    ).toBe(404);
  });
});
