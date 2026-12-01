import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { EstimateDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { attachments, auditLog, estimateLines, estimateOptions, estimates } from '../../db/schema';
import { canonicalJson, sha256Hex } from '../../lib/crypto';
import { seedPriceBook } from '../pricebook/seed';
import { asSnapshot } from './document';
import { ESTIMATE_TERMS_VERSION } from './terms';
import { SIGNATURE_PNG, allKeys, createJob, createMembership } from './testing';

vi.mock('../notifications/service', async (importOriginal) =>
  (await import('./testing')).mockNotifications(await importOriginal<object>()),
);

let t: TestContext;
let owner: TestActor;
let tech: TestActor;
let otherTech: TestActor;
let customer: { id: string; propertyId: string };
let job: { id: string };

const base = '/api/v1/team/estimates';

beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => {
  await t.reset();
  owner = await t.staff('owner');
  tech = await t.staff('technician');
  otherTech = await t.staff('technician');
  customer = await t.customer();
  job = await createJob(t.db, {
    customerId: customer.id,
    propertyId: customer.propertyId,
    technicianIds: [tech.id],
  });
  await seedPriceBook(t.db);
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

/** A sent estimate with two options (good / better), built by the technician. */
async function sentEstimate(): Promise<EstimateDto> {
  const { priceBookItems } = await import('../../db/schema');
  await t.db
    .update(priceBookItems)
    .set({ unitCostCents: 3500 })
    .where(eq(priceBookItems.code, 'CAP-DUAL'));
  const rows = await t.db.select().from(priceBookItems);
  const id = (code: string) => rows.find((r) => r.code === code)!.id;
  const created: EstimateDto = (
    await call(tech, 'POST', base, {
      jobId: job.id,
      title: 'Restore cooling',
      internalNotes: 'Unit is 15 years old',
      options: [{ name: 'Repair' }, { name: 'Repair + UV light', recommended: true }],
    })
  ).json();
  const [good, better] = created.options;
  await call(tech, 'POST', `${base}/${created.id}/options/${good!.id}/lines`, {
    priceBookItemId: id('CAP-DUAL'),
  });
  await call(tech, 'POST', `${base}/${created.id}/options/${better!.id}/lines`, {
    priceBookItemId: id('CAP-DUAL'),
  });
  await call(tech, 'POST', `${base}/${created.id}/options/${better!.id}/lines`, {
    priceBookItemId: id('UV-LIGHT'),
  });
  const sent = await call(tech, 'POST', `${base}/${created.id}/send`);
  expect(sent.statusCode).toBe(200);
  return sent.json();
}

function signBody(estimate: EstimateDto, optionIndex = 0, extra: Record<string, unknown> = {}) {
  return {
    optionId: estimate.options[optionIndex]!.id,
    signerName: 'María López',
    signaturePng: SIGNATURE_PNG,
    ...extra,
  };
}

describe('signing on the technician’s phone', () => {
  it('seals the estimate: approved, locked, signature stored, hash, audit', async () => {
    const estimate = await sentEstimate();
    const res = await call(tech, 'POST', `${base}/${estimate.id}/sign`, signBody(estimate, 1));
    expect(res.statusCode).toBe(200);
    const signed: EstimateDto = res.json();
    expect(signed).toMatchObject({
      status: 'approved',
      locked: true,
      approvedOptionId: estimate.options[1]!.id,
      canSign: false,
    });
    expect(signed.signature).toMatchObject({
      signerName: 'María López',
      signedVia: 'technician_device',
      sealVerified: true,
    });
    expect(signed.options.find((o) => o.approved)!.name).toBe('Repair + UV light');

    const [row] = await t.db.select().from(estimates).where(eq(estimates.id, estimate.id));
    expect(row!.signedByPortalUserId).toBeNull();
    expect(row!.signedVia).toBe('technician_device');
    const [file] = await t.db
      .select()
      .from(attachments)
      .where(eq(attachments.id, row!.signatureAttachmentId!));
    expect(file).toMatchObject({
      ownerType: 'signature',
      ownerId: estimate.id,
      contentType: 'image/png',
      customerId: customer.id,
    });
    // Stored re-encoded (clean pixels only): same picture size, hash recorded for the stored bytes.
    const stored = await t.app.deps.storage.get(file!.storageKey);
    const original = await sharp(Buffer.from(SIGNATURE_PNG.split(',')[1]!, 'base64')).metadata();
    const meta = await sharp(stored).metadata();
    expect(meta.format).toBe('png');
    expect([meta.width, meta.height]).toEqual([original.width, original.height]);
    expect(file!.sha256).toBe(sha256Hex(stored));

    const audits = await t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'estimate.signed'), eq(auditLog.entityId, estimate.id)));
    expect(audits).toHaveLength(1);
    expect(audits[0]!.actorId).toBe(tech.id);
    expect(audits[0]!.metadata).toMatchObject({ snapshotSha256: row!.snapshotSha256 });
  });

  it('only lets technicians sign estimates of jobs assigned to them', async () => {
    const estimate = await sentEstimate();
    expect(
      (await call(otherTech, 'POST', `${base}/${estimate.id}/sign`, signBody(estimate))).statusCode,
    ).toBe(404);
    expect(
      (await call(tech, 'POST', `${base}/${estimate.id}/sign`, signBody(estimate))).statusCode,
    ).toBe(200);
  });

  it('validates the signature image', async () => {
    const estimate = await sentEstimate();
    const jpeg = `data:image/png;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(60).fill(0)]).toString('base64')}`;
    const tooBig = `data:image/png;base64,${Buffer.concat([
      Buffer.from(SIGNATURE_PNG.split(',')[1]!, 'base64'),
      Buffer.alloc(600 * 1024),
    ]).toString('base64')}`;
    for (const signaturePng of ['not-a-data-url', 'data:image/jpeg;base64,AAAA', jpeg, tooBig]) {
      const res = await call(
        tech,
        'POST',
        `${base}/${estimate.id}/sign`,
        signBody(estimate, 0, { signaturePng }),
      );
      expect(res.statusCode).toBe(400);
      expect(res.json().error.fields).toHaveProperty('signaturePng');
    }
    expect(
      (
        await call(
          tech,
          'POST',
          `${base}/${estimate.id}/sign`,
          signBody(estimate, 0, { signerName: '' }),
        )
      ).statusCode,
    ).toBe(400);
    expect(await t.db.select().from(attachments)).toHaveLength(0);
  });

  it('refuses drafts, expired estimates, foreign options and signing twice', async () => {
    const draft: EstimateDto = (
      await call(tech, 'POST', base, { jobId: job.id, title: 'Draft' })
    ).json();
    expect((await call(tech, 'POST', `${base}/${draft.id}/sign`, signBody(draft))).statusCode).toBe(
      409,
    );

    const estimate = await sentEstimate();
    const foreign = await call(
      tech,
      'POST',
      `${base}/${estimate.id}/sign`,
      signBody(estimate, 0, { optionId: draft.options[0]!.id }),
    );
    expect(foreign.statusCode).toBe(400);

    await t.db
      .update(estimates)
      .set({ validUntil: new Date(Date.now() - 60_000) })
      .where(eq(estimates.id, estimate.id));
    expect(
      (await call(tech, 'POST', `${base}/${estimate.id}/sign`, signBody(estimate))).statusCode,
    ).toBe(409);
    await t.db
      .update(estimates)
      .set({ validUntil: new Date(Date.now() + 86_400_000) })
      .where(eq(estimates.id, estimate.id));

    expect(
      (await call(tech, 'POST', `${base}/${estimate.id}/sign`, signBody(estimate))).statusCode,
    ).toBe(200);
    expect(
      (await call(tech, 'POST', `${base}/${estimate.id}/sign`, signBody(estimate, 1))).statusCode,
    ).toBe(409);
    expect(await t.db.select().from(attachments)).toHaveLength(1);
  });
});

describe('sealed copy', () => {
  it('is canonical JSON with a stable hash and never contains costs or internal notes', async () => {
    await createMembership(t.db, customer.id);
    const estimate = await sentEstimate();
    await call(tech, 'POST', `${base}/${estimate.id}/sign`, signBody(estimate, 1));
    const [row] = await t.db.select().from(estimates).where(eq(estimates.id, estimate.id));

    // Re-hashing what the database returns gives the stored hash.
    expect(sha256Hex(canonicalJson(row!.snapshot))).toBe(row!.snapshotSha256);
    const snapshot = asSnapshot(row!.snapshot)!;
    expect(snapshot.chosenOptionId).toBe(estimate.options[1]!.id);
    expect(snapshot.options).toHaveLength(2);
    expect(snapshot.terms.version).toBe(ESTIMATE_TERMS_VERSION);
    expect(snapshot.terms.en[0]).toContain('30 days');
    expect(snapshot.terms.es[0]).toContain('30 días');
    expect(snapshot.signature).toMatchObject({
      signerName: 'María López',
      signedVia: 'technician_device',
      staffUserId: tech.id,
    });
    expect(snapshot.signature.imageSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(snapshot.customer.id).toBe(customer.id);
    expect(snapshot.pricingContext.membership?.plan).toBe('deep_freeze');
    const chosen = snapshot.options.find((o) => o.id === snapshot.chosenOptionId)!;
    expect(chosen.pricing.appliedRules.map((r) => r.code)).toContain('member_discount_applied');

    const keys = allKeys(snapshot);
    for (const forbidden of [
      'unitCostCents',
      'costCents',
      'marginCents',
      'internalNotes',
      'accessNotes',
    ]) {
      expect(keys.has(forbidden)).toBe(false);
    }
    expect(JSON.stringify(snapshot)).not.toContain('15 years old');
  });

  it('cannot be changed through the API (409)', async () => {
    const estimate = await sentEstimate();
    await call(tech, 'POST', `${base}/${estimate.id}/sign`, signBody(estimate));
    const option = estimate.options[0]!;
    const line = estimate.options[0]!.lines[0]!;
    const attempts = [
      call(owner, 'PATCH', `${base}/${estimate.id}`, { title: 'Changed' }),
      call(owner, 'POST', `${base}/${estimate.id}/options`, { name: 'Sneaky' }),
      call(owner, 'PATCH', `${base}/${estimate.id}/options/${option.id}`, { name: 'Sneaky' }),
      call(owner, 'DELETE', `${base}/${estimate.id}/options/${option.id}`),
      call(owner, 'POST', `${base}/${estimate.id}/options/${option.id}/lines`, {
        kind: 'fee',
        description: 'x',
        unitPriceCents: 1,
      }),
      call(owner, 'PATCH', `${base}/${estimate.id}/lines/${line.id}`, { unitPriceCents: 1 }),
      call(owner, 'DELETE', `${base}/${estimate.id}/lines/${line.id}`),
      call(owner, 'POST', `${base}/${estimate.id}/void`, {}),
      call(owner, 'POST', `${base}/${estimate.id}/decline`, {}),
      call(owner, 'POST', `${base}/${estimate.id}/send`),
    ];
    for (const res of await Promise.all(attempts)) expect(res.statusCode).toBe(409);
    // Internal notes may still be added.
    expect(
      (await call(owner, 'PATCH', `${base}/${estimate.id}`, { internalNotes: 'Paid deposit' }))
        .statusCode,
    ).toBe(200);
  });

  it('cannot be changed directly in the database either (triggers)', async () => {
    const estimate = await sentEstimate();
    await call(tech, 'POST', `${base}/${estimate.id}/sign`, signBody(estimate));
    const optionId = estimate.options[0]!.id;
    const lineId = estimate.options[0]!.lines[0]!.id;
    await expect(
      t.db.update(estimates).set({ title: 'Changed' }).where(eq(estimates.id, estimate.id)),
    ).rejects.toThrow();
    await expect(
      t.db
        .update(estimates)
        .set({ snapshot: { forged: true } })
        .where(eq(estimates.id, estimate.id)),
    ).rejects.toThrow();
    await expect(
      t.db.update(estimates).set({ locked: false }).where(eq(estimates.id, estimate.id)),
    ).rejects.toThrow();
    await expect(t.db.delete(estimates).where(eq(estimates.id, estimate.id))).rejects.toThrow();
    await expect(
      t.db.update(estimateLines).set({ unitPriceCents: 1 }).where(eq(estimateLines.id, lineId)),
    ).rejects.toThrow();
    await expect(t.db.delete(estimateLines).where(eq(estimateLines.id, lineId))).rejects.toThrow();
    await expect(
      t.db
        .insert(estimateLines)
        .values({ optionId, kind: 'fee', description: 'x', quantity: 1, unitPriceCents: 1 }),
    ).rejects.toThrow();
    await expect(
      t.db.update(estimateOptions).set({ name: 'x' }).where(eq(estimateOptions.id, optionId)),
    ).rejects.toThrow();
  });

  it('shows the sealed prices even if the membership changes later', async () => {
    const membershipId = await createMembership(t.db, customer.id);
    const estimate = await sentEstimate();
    const signed: EstimateDto = (
      await call(tech, 'POST', `${base}/${estimate.id}/sign`, signBody(estimate))
    ).json();
    const { memberships } = await import('../../db/schema');
    await t.db
      .update(memberships)
      .set({ status: 'canceled' })
      .where(eq(memberships.id, membershipId));
    const later: EstimateDto = (await call(owner, 'GET', `${base}/${estimate.id}`)).json();
    expect(later.options[0]!.pricing.totalCents).toBe(signed.options[0]!.pricing.totalCents);
    expect(later.options[0]!.pricing.discountCents).toBe(2850);
    // Owner still sees costs on a signed estimate (from the locked lines, not the sealed copy).
    expect(later.options[0]!.pricing.costCents).toBe(3500);
  });

  it('prints the signed copy with signature and seal, in English and Spanish', async () => {
    const estimate = await sentEstimate();
    await call(tech, 'POST', `${base}/${estimate.id}/sign`, signBody(estimate, 1));
    for (const lang of ['en', 'es']) {
      const res = await call(tech, 'GET', `${base}/${estimate.id}/pdf?lang=${lang}`);
      expect(res.statusCode).toBe(200);
      expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
      expect(res.headers['content-disposition']).toMatch(/E-\d+\.pdf/);
    }
  });
});
