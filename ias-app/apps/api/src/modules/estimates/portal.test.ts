import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { EstimateDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { estimates, priceBookItems } from '../../db/schema';
import { seedPriceBook } from '../pricebook/seed';
import { SIGNATURE_PNG, allKeys, createJob } from './testing';

vi.mock('../notifications/service', async (importOriginal) =>
  (await import('./testing')).mockNotifications(await importOriginal<object>()),
);

let t: TestContext;
let owner: TestActor;
let customer: { id: string; propertyId: string };
let approver: TestActor;
let viewer: TestActor;
let stranger: TestActor;

const team = '/api/v1/team/estimates';
const portal = '/api/v1/portal/estimates';

beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => {
  await t.reset();
  owner = await t.staff('owner');
  customer = await t.customer({ language: 'es' });
  approver = await t.portalUser(customer.id);
  viewer = await t.portalUser(customer.id, { canApprove: false });
  const other = await t.customer();
  stranger = await t.portalUser(other.id);
  await seedPriceBook(t.db);
  await t.db
    .update(priceBookItems)
    .set({ unitCostCents: 3500 })
    .where(eq(priceBookItems.code, 'CAP-DUAL'));
});
afterAll(async () => t.close());

async function estimateFor(send = true): Promise<EstimateDto> {
  const job = await createJob(t.db, { customerId: customer.id, propertyId: customer.propertyId });
  const [item] = await t.db
    .select()
    .from(priceBookItems)
    .where(eq(priceBookItems.code, 'CAP-DUAL'));
  const created: EstimateDto = (
    await t.app.inject({
      method: 'POST',
      url: team,
      headers: owner.headers,
      payload: { jobId: job.id, title: 'Cambio de capacitor', internalNotes: 'Secret note' },
    })
  ).json();
  await t.app.inject({
    method: 'POST',
    url: `${team}/${created.id}/options/${created.options[0]!.id}/lines`,
    headers: owner.headers,
    payload: { priceBookItemId: item!.id },
  });
  if (send)
    await t.app.inject({
      method: 'POST',
      url: `${team}/${created.id}/send`,
      headers: owner.headers,
    });
  return (
    await t.app.inject({ method: 'GET', url: `${team}/${created.id}`, headers: owner.headers })
  ).json();
}

function sign(actor: TestActor, estimate: EstimateDto) {
  return t.app.inject({
    method: 'POST',
    url: `${portal}/${estimate.id}/sign`,
    headers: actor.headers,
    payload: {
      optionId: estimate.options[0]!.id,
      signerName: 'María López',
      signaturePng: SIGNATURE_PNG,
    },
  });
}

describe('client app estimates', () => {
  it('lists only the customer’s sent estimates, never drafts', async () => {
    const sent = await estimateFor();
    await estimateFor(false);
    const res = await t.app.inject({ method: 'GET', url: portal, headers: approver.headers });
    expect(res.statusCode).toBe(200);
    expect(res.json().items.map((e: { id: string }) => e.id)).toEqual([sent.id]);
    expect(
      (await t.app.inject({ method: 'GET', url: portal, headers: stranger.headers })).json().items,
    ).toHaveLength(0);
  });

  it('shows prices without costs or internal notes, and marks it viewed once', async () => {
    const estimate = await estimateFor();
    const res = await t.app.inject({
      method: 'GET',
      url: `${portal}/${estimate.id}`,
      headers: approver.headers,
    });
    expect(res.statusCode).toBe(200);
    const dto: EstimateDto = res.json();
    expect(dto).toMatchObject({ status: 'viewed', canSign: true });
    expect(dto.options[0]!.pricing.totalCents).toBe(28500 + 1995);
    const keys = allKeys(dto);
    for (const forbidden of ['internalNotes', 'unitCostCents', 'costCents', 'marginCents'])
      expect(keys.has(forbidden)).toBe(false);
    expect(JSON.stringify(dto)).not.toContain('Secret note');

    const [row] = await t.db.select().from(estimates).where(eq(estimates.id, estimate.id));
    const firstView = row!.viewedAt!;
    await t.app.inject({
      method: 'GET',
      url: `${portal}/${estimate.id}`,
      headers: approver.headers,
    });
    const [again] = await t.db.select().from(estimates).where(eq(estimates.id, estimate.id));
    expect(again!.viewedAt!.getTime()).toBe(firstView.getTime());
  });

  it('returns 404 for drafts and for another customer’s estimates', async () => {
    const draft = await estimateFor(false);
    const sent = await estimateFor();
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: `${portal}/${draft.id}`,
          headers: approver.headers,
        })
      ).statusCode,
    ).toBe(404);
    for (const url of [`${portal}/${sent.id}`, `${portal}/${sent.id}/pdf`]) {
      expect(
        (await t.app.inject({ method: 'GET', url, headers: stranger.headers })).statusCode,
      ).toBe(404);
    }
    expect((await sign(stranger, sent)).statusCode).toBe(404);
    const decline = await t.app.inject({
      method: 'POST',
      url: `${portal}/${sent.id}/decline`,
      headers: stranger.headers,
      payload: {},
    });
    expect(decline.statusCode).toBe(404);
  });

  it('requires a signed-in, approved customer', async () => {
    const estimate = await estimateFor();
    expect((await t.app.inject({ method: 'GET', url: portal })).statusCode).toBe(401);
    expect(
      (await t.app.inject({ method: 'GET', url: portal, headers: owner.headers })).statusCode,
    ).toBe(401);
    const pending = await t.portalUser(null);
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: `${portal}/${estimate.id}`,
          headers: pending.headers,
        })
      ).statusCode,
    ).toBe(403);
  });

  it('lets an approver sign in the app (signedVia client_app)', async () => {
    const estimate = await estimateFor();
    const res = await sign(approver, estimate);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      status: 'approved',
      locked: true,
      signature: { signedVia: 'client_app', sealVerified: true },
    });
    const [row] = await t.db.select().from(estimates).where(eq(estimates.id, estimate.id));
    expect(row!.signedByPortalUserId).toBe(approver.id);
    expect(row!.signerIp).toBeTruthy();
  });

  it('does not let people without approval rights sign or decline (403)', async () => {
    const estimate = await estimateFor();
    const view: EstimateDto = (
      await t.app.inject({
        method: 'GET',
        url: `${portal}/${estimate.id}`,
        headers: viewer.headers,
      })
    ).json();
    expect(view.canSign).toBe(false);
    expect((await sign(viewer, estimate)).statusCode).toBe(403);
    const decline = await t.app.inject({
      method: 'POST',
      url: `${portal}/${estimate.id}/decline`,
      headers: viewer.headers,
      payload: {},
    });
    expect(decline.statusCode).toBe(403);
  });

  it('lets the customer decline, after which it can no longer be signed', async () => {
    const estimate = await estimateFor();
    const res = await t.app.inject({
      method: 'POST',
      url: `${portal}/${estimate.id}/decline`,
      headers: approver.headers,
      payload: { reason: 'Lo pensaré' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'declined', declineReason: 'Lo pensaré' });
    expect((await sign(approver, estimate)).statusCode).toBe(409);
  });

  it('downloads the PDF of its own estimate', async () => {
    const estimate = await estimateFor();
    const res = await t.app.inject({
      method: 'GET',
      url: `${portal}/${estimate.id}/pdf`,
      headers: approver.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    const bad = await t.app.inject({
      method: 'GET',
      url: `${portal}/${estimate.id}/pdf?lang=fr`,
      headers: approver.headers,
    });
    expect(bad.statusCode).toBe(400);
  });
});
