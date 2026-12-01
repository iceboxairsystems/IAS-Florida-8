/**
 * Short-lived file links: GET .../attachments/:id/url, .../estimates/:id/pdf-url,
 * .../invoices/:id/pdf-url (team and portal) and GET /api/v1/files/:token.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FILE_URL_TTL_SECONDS, resolveFileUrl, type FileUrlDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import {
  attachments,
  estimateLines,
  estimateOptions,
  estimates,
  invoiceLines,
  invoices,
  portalUsers,
  sessions,
  staffUsers,
} from '../../db/schema';
import type { Storage } from '../../lib/storage';
import { seedJob } from '../jobs/test-utils';
import { attachmentFileUrl } from './service';
import { signFileToken, verifyFileToken, type FileSubject } from './token';

let t: TestContext;

beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => t.reset());
afterEach(() => vi.useRealTimers());
afterAll(async () => t.close());

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

interface Fixture {
  customerId: string;
  jobId: string;
  photoId: string;
  hiddenPhotoId: string;
  estimateId: string;
  invoiceId: string;
}

let fileCounter = 0;
async function storedPhoto(customerId: string, jobId: string, visibleToCustomer = true): Promise<string> {
  fileCounter += 1;
  const full = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#2563eb' } }).jpeg().toBuffer();
  const thumb = await sharp({ create: { width: 16, height: 12, channels: 3, background: '#2563eb' } }).jpeg().toBuffer();
  const key = `jobs/${jobId}/${randomUUID()}.jpg`;
  const thumbKey = `jobs/${jobId}/${randomUUID()}-thumb.jpg`;
  await t.app.deps.storage.put(key, full, 'image/jpeg');
  await t.app.deps.storage.put(thumbKey, thumb, 'image/jpeg');
  const [row] = await t.db
    .insert(attachments)
    .values({
      ownerType: 'job',
      ownerId: jobId,
      customerId,
      jobId,
      storageKey: key,
      thumbStorageKey: thumbKey,
      contentType: 'image/jpeg',
      byteSize: full.length,
      sha256: `test-${fileCounter}`,
      visibleToCustomer,
    })
    .returning();
  return row!.id;
}

async function fixture(technicianIds: string[] = []): Promise<Fixture> {
  const c = await t.customer();
  const job = await seedJob(t.db, c, { status: 'in_progress', startedAt: new Date() }, technicianIds);
  const photoId = await storedPhoto(c.id, job.id);
  const hiddenPhotoId = await storedPhoto(c.id, job.id, false);
  const [estimate] = await t.db
    .insert(estimates)
    .values({
      customerId: c.id,
      propertyId: c.propertyId,
      jobId: job.id,
      title: 'Replace capacitor',
      status: 'sent',
      sentAt: new Date(),
      validUntil: new Date(Date.now() + 14 * 24 * 3600_000),
    })
    .returning();
  const [option] = await t.db.insert(estimateOptions).values({ estimateId: estimate!.id, name: 'Option 1' }).returning();
  await t.db.insert(estimateLines).values({
    optionId: option!.id,
    kind: 'material',
    description: 'Run capacitor',
    quantity: 1,
    unitPriceCents: 18_000,
  });
  const [invoice] = await t.db
    .insert(invoices)
    .values({
      customerId: c.id,
      propertyId: c.propertyId,
      jobId: job.id,
      status: 'draft',
      itemsCents: 18_000,
      totalCents: 18_000,
    })
    .returning();
  await t.db.insert(invoiceLines).values({
    invoiceId: invoice!.id,
    kind: 'material',
    description: 'Run capacitor',
    quantity: 1,
    unitPriceCents: 18_000,
    amountCents: 18_000,
  });
  // Lines are frozen once the invoice leaves draft (database guard): add them first.
  await t.db.update(invoices).set({ status: 'open', issuedAt: new Date() }).where(eq(invoices.id, invoice!.id));
  return {
    customerId: c.id,
    jobId: job.id,
    photoId,
    hiddenPhotoId,
    estimateId: estimate!.id,
    invoiceId: invoice!.id,
  };
}

async function getJson(actor: TestActor | null, url: string) {
  return t.app.inject({ method: 'GET', url, headers: actor?.headers ?? {} });
}

async function mint(actor: TestActor, url: string): Promise<FileUrlDto> {
  const res = await getJson(actor, url);
  expect(res.statusCode, url).toBe(200);
  return res.json<FileUrlDto>();
}

/** Opens a file link the way an <img> tag or the system browser would: no session at all. */
function open(link: string, remoteAddress = '10.9.0.1') {
  return t.app.inject({ method: 'GET', url: link, remoteAddress });
}

function tokenOf(link: string): string {
  return link.split('/').pop()!;
}

// ---------------------------------------------------------------------------
// Token format
// ---------------------------------------------------------------------------

describe('file tokens', () => {
  const key = randomBytes(32).toString('base64');
  const subject: FileSubject = { type: 'portal', id: randomUUID(), sessionId: randomUUID() };
  const resource = { kind: 'attachment' as const, id: randomUUID(), size: 'thumb' as const };

  it('round-trips the resource, the subject and the expiry', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    const { token, expiresAt } = signFileToken(key, resource, subject, now);
    expect(expiresAt.toISOString()).toBe('2026-12-01T12:05:00.000Z');
    const result = verifyFileToken(key, token, new Date('2026-12-01T12:04:59Z'));
    expect(result).toEqual({ ok: true, grant: { resource, subject, expiresAt } });
    expect(token.length).toBeLessThan(400);
  });

  it('never lives longer than five minutes', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    const { expiresAt } = signFileToken(key, resource, subject, now, 3600);
    expect(expiresAt.getTime() - now.getTime()).toBe(FILE_URL_TTL_SECONDS * 1000);
  });

  it('expires', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    const { token } = signFileToken(key, resource, subject, now);
    expect(verifyFileToken(key, token, new Date('2026-12-01T12:05:00Z'))).toEqual({ ok: false, reason: 'expired' });
  });

  it('rejects tampering, other keys and garbage', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    const { token } = signFileToken(key, resource, subject, now);
    const [payload, signature] = token.split('.') as [string, string];

    // Another resource id with the original signature.
    const body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
    const forged = Buffer.from(JSON.stringify({ ...body, r: randomUUID() })).toString('base64url');
    // A much later expiry with the original signature.
    const extended = Buffer.from(JSON.stringify({ ...body, e: (body.e as number) + 86_400 })).toString('base64url');
    const flipped = signature.slice(0, -1) + (signature.endsWith('A') ? 'B' : 'A');
    const otherKey = signFileToken(randomBytes(32).toString('base64'), resource, subject, now).token;

    for (const bad of [
      `${forged}.${signature}`,
      `${extended}.${signature}`,
      `${payload}.${flipped}`,
      otherKey,
      payload,
      `${token}.x`,
      'not-a-token',
      `${'a'.repeat(1100)}.${signature}`,
    ]) {
      expect(verifyFileToken(key, bad, now), bad.slice(0, 40)).toEqual({ ok: false, reason: 'invalid' });
    }
  });

  it('rejects a validly signed payload that expires too far ahead (never issued by us)', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    const { token } = signFileToken(key, resource, subject, new Date(now.getTime() + 3600_000));
    expect(verifyFileToken(key, token, now)).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('resolveFileUrl', () => {
  it('keeps absolute URLs and prefixes API paths with the API origin', () => {
    expect(resolveFileUrl('https://bucket.r2.example/a.jpg?X-Amz=1', 'https://api.iasflorida.com')).toBe(
      'https://bucket.r2.example/a.jpg?X-Amz=1',
    );
    expect(resolveFileUrl('/api/v1/files/abc.def', 'https://api.iasflorida.com/')).toBe(
      'https://api.iasflorida.com/api/v1/files/abc.def',
    );
    expect(resolveFileUrl('/api/v1/files/abc.def', '')).toBe('/api/v1/files/abc.def');
  });
});

// ---------------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------------

describe('photo links', () => {
  it('team: the office gets a link that serves the photo without a session', async () => {
    const owner = await t.staff('owner');
    const d = await fixture();
    const link = await mint(owner, `/api/v1/team/attachments/${d.photoId}/url?size=full`);
    expect(link.url).toMatch(/^\/api\/v1\/files\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    const expiresIn = Date.parse(link.expiresAt) - Date.now();
    expect(expiresIn).toBeGreaterThan(290_000);
    expect(expiresIn).toBeLessThanOrEqual(300_000);

    const res = await open(link.url);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    const meta = await sharp(res.rawPayload).metadata();
    expect(meta.width).toBe(64);

    const thumb = await mint(owner, `/api/v1/team/attachments/${d.photoId}/url?size=thumb`);
    expect((await sharp((await open(thumb.url)).rawPayload).metadata()).width).toBe(16);
  });

  it('team: technicians only get links to photos of their own jobs', async () => {
    const tech = await t.staff('technician');
    const mine = await fixture([tech.id]);
    const other = await fixture();
    expect((await getJson(tech, `/api/v1/team/attachments/${mine.photoId}/url`)).statusCode).toBe(200);
    expect((await getJson(tech, `/api/v1/team/attachments/${other.photoId}/url`)).statusCode).toBe(404);
    expect((await getJson(tech, `/api/v1/team/attachments/${randomUUID()}/url`)).statusCode).toBe(404);
  });

  it('portal: customers get links to their visible photos only', async () => {
    const d = await fixture();
    const me = await t.portalUser(d.customerId);
    const link = await mint(me, `/api/v1/portal/attachments/${d.photoId}/url?size=thumb`);
    const res = await open(link.url);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');

    expect((await getJson(me, `/api/v1/portal/attachments/${d.hiddenPhotoId}/url`)).statusCode).toBe(404);
  });

  it("portal: another customer's photo is a 404", async () => {
    const victim = await fixture();
    const attacker = await t.portalUser((await t.customer()).id);
    expect((await getJson(attacker, `/api/v1/portal/attachments/${victim.photoId}/url`)).statusCode).toBe(404);
  });

  it('refuses anonymous callers, the wrong app and sign-ups waiting for approval', async () => {
    const d = await fixture();
    const owner = await t.staff('owner');
    const customer = await t.portalUser(d.customerId);
    const pending = await t.portalUser(null);
    expect((await getJson(null, `/api/v1/team/attachments/${d.photoId}/url`)).statusCode).toBe(401);
    expect((await getJson(null, `/api/v1/portal/attachments/${d.photoId}/url`)).statusCode).toBe(401);
    expect((await getJson(customer, `/api/v1/team/attachments/${d.photoId}/url`)).statusCode).toBe(401);
    expect((await getJson(owner, `/api/v1/portal/attachments/${d.photoId}/url`)).statusCode).toBe(401);
    expect((await getJson(pending, `/api/v1/portal/attachments/${d.photoId}/url`)).statusCode).toBe(403);
  });

  it('validates the size', async () => {
    const owner = await t.staff('owner');
    const d = await fixture();
    const res = await getJson(owner, `/api/v1/team/attachments/${d.photoId}/url?size=huge`);
    expect(res.statusCode).toBe(400);
    expect((await getJson(owner, '/api/v1/team/attachments/not-a-uuid/url')).statusCode).toBe(400);
  });

  it('S3/R2 storage: answers the presigned URL of the right object', async () => {
    const d = await fixture();
    const [row] = await t.db.select().from(attachments).where(eq(attachments.id, d.photoId));
    const signed: { key: string; expires: number | undefined }[] = [];
    const storage = {
      signedUrl: async (key: string, expires?: number) => {
        signed.push({ key, expires });
        return `https://bucket.account.r2.cloudflarestorage.com/${key}?X-Amz-Signature=abc`;
      },
    } as unknown as Storage;
    const request = { auth: null } as unknown as FastifyRequest;
    const link = await attachmentFileUrl({ config: t.config, storage }, request, row!, 'thumb');
    expect(link.url).toBe(`https://bucket.account.r2.cloudflarestorage.com/${row!.thumbStorageKey}?X-Amz-Signature=abc`);
    expect(signed).toEqual([{ key: row!.thumbStorageKey, expires: FILE_URL_TTL_SECONDS }]);
  });
});

// ---------------------------------------------------------------------------
// PDFs
// ---------------------------------------------------------------------------

describe('PDF links', () => {
  it('team: estimate and invoice PDFs are rendered when the link is opened', async () => {
    const dispatcher = await t.staff('dispatcher');
    const d = await fixture();
    for (const url of [
      `/api/v1/team/estimates/${d.estimateId}/pdf-url?lang=es`,
      `/api/v1/team/invoices/${d.invoiceId}/pdf-url`,
    ]) {
      const link = await mint(dispatcher, url);
      expect(link.url).toMatch(/^\/api\/v1\/files\//);
      const res = await open(link.url);
      expect(res.statusCode, url).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(String(res.headers['content-disposition'])).toMatch(/^inline; filename=".+\.pdf"$/);
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(String(res.headers['content-security-policy'])).toContain("object-src 'self'");
      expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    }
  });

  it('portal: the customer opens their own estimate and invoice', async () => {
    const d = await fixture();
    const me = await t.portalUser(d.customerId);
    for (const url of [`/api/v1/portal/estimates/${d.estimateId}/pdf-url`, `/api/v1/portal/invoices/${d.invoiceId}/pdf-url?lang=en`]) {
      const res = await open((await mint(me, url)).url);
      expect(res.statusCode, url).toBe(200);
      expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    }
  });

  it("portal: another customer's estimate or invoice is a 404", async () => {
    const victim = await fixture();
    const attacker = await t.portalUser((await t.customer()).id, { canApprove: true });
    for (const url of [
      `/api/v1/portal/estimates/${victim.estimateId}/pdf-url`,
      `/api/v1/portal/invoices/${victim.invoiceId}/pdf-url`,
    ]) {
      expect((await getJson(attacker, url)).statusCode, url).toBe(404);
    }
  });

  it('portal: drafts are not reachable', async () => {
    const d = await fixture();
    const me = await t.portalUser(d.customerId);
    await t.db.update(invoices).set({ status: 'draft', issuedAt: null }).where(eq(invoices.id, d.invoiceId));
    expect((await getJson(me, `/api/v1/portal/invoices/${d.invoiceId}/pdf-url`)).statusCode).toBe(404);
  });

  it('team: technicians only reach PDFs of their own jobs', async () => {
    const tech = await t.staff('technician');
    const d = await fixture();
    expect((await getJson(tech, `/api/v1/team/estimates/${d.estimateId}/pdf-url`)).statusCode).toBe(404);
    expect((await getJson(tech, `/api/v1/team/invoices/${d.invoiceId}/pdf-url`)).statusCode).toBe(404);
  });

  it('refuses anonymous callers and validates the language', async () => {
    const owner = await t.staff('owner');
    const d = await fixture();
    expect((await getJson(null, `/api/v1/team/estimates/${d.estimateId}/pdf-url`)).statusCode).toBe(401);
    expect((await getJson(null, `/api/v1/portal/invoices/${d.invoiceId}/pdf-url`)).statusCode).toBe(401);
    expect((await getJson(owner, `/api/v1/team/estimates/${d.estimateId}/pdf-url?lang=fr`)).statusCode).toBe(400);
    expect((await getJson(owner, `/api/v1/team/invoices/${d.invoiceId}/pdf-url?lang=fr`)).statusCode).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// The file route: expiry, tampering, access checked again
// ---------------------------------------------------------------------------

describe('GET /files/:token', () => {
  it('stops working after five minutes (403, so the app asks for a new link)', async () => {
    const d = await fixture();
    const me = await t.portalUser(d.customerId);
    const link = await mint(me, `/api/v1/portal/attachments/${d.photoId}/url`);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + (FILE_URL_TTL_SECONDS + 1) * 1000);
    const res = await open(link.url);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('forbidden');
  });

  it("a forged token for another customer's file is a 404", async () => {
    const victim = await fixture();
    const mineFixture = await fixture();
    const me = await t.portalUser(mineFixture.customerId);
    const link = await mint(me, `/api/v1/portal/attachments/${mineFixture.photoId}/url`);
    const [payload, signature] = tokenOf(link.url).split('.') as [string, string];
    const body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
    const forged = Buffer.from(JSON.stringify({ ...body, r: victim.photoId })).toString('base64url');
    const res = await open(`/api/v1/files/${forged}.${signature}`);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
    // Garbage and a changed signature too.
    expect((await open(`/api/v1/files/${payload}.${signature.slice(0, -2)}xx`)).statusCode).toBe(404);
    expect((await open('/api/v1/files/nope')).statusCode).toBe(404);
  });

  it("a valid token naming another customer's file is still refused (access checked again)", async () => {
    const victim = await fixture();
    const attacker = await t.portalUser((await t.customer()).id);
    const [session] = await t.db.select().from(sessions).where(eq(sessions.subjectId, attacker.id));
    const subject: FileSubject = { type: 'portal', id: attacker.id, sessionId: session!.id };
    for (const resource of [
      { kind: 'attachment' as const, id: victim.photoId, size: 'full' as const },
      { kind: 'estimate_pdf' as const, id: victim.estimateId, lang: null },
      { kind: 'invoice_pdf' as const, id: victim.invoiceId, lang: null },
    ]) {
      const { token } = signFileToken(t.config.APP_HMAC_KEY, resource, subject);
      expect((await open(`/api/v1/files/${token}`)).statusCode, resource.kind).toBe(404);
    }
  });

  it('dies with the session and with the account', async () => {
    const d = await fixture();
    const me = await t.portalUser(d.customerId);
    const link = await mint(me, `/api/v1/portal/attachments/${d.photoId}/url`);
    expect((await open(link.url)).statusCode).toBe(200);
    const out = await t.app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { ...me.headers, 'x-requested-with': 'ias-app' },
    });
    expect(out.statusCode).toBe(204);
    expect((await open(link.url)).statusCode).toBe(404);

    const owner = await t.staff('owner');
    const staffLink = await mint(owner, `/api/v1/team/invoices/${d.invoiceId}/pdf-url`);
    await t.db.update(staffUsers).set({ active: false }).where(eq(staffUsers.id, owner.id));
    expect((await open(staffLink.url)).statusCode).toBe(404);

    const other = await t.portalUser(d.customerId);
    const otherLink = await mint(other, `/api/v1/portal/estimates/${d.estimateId}/pdf-url`);
    await t.db.update(portalUsers).set({ status: 'disabled' }).where(eq(portalUsers.id, other.id));
    expect((await open(otherLink.url)).statusCode).toBe(404);
  });

  it('a photo hidden from the customer after the link was made is no longer served', async () => {
    const d = await fixture();
    const me = await t.portalUser(d.customerId);
    const link = await mint(me, `/api/v1/portal/attachments/${d.photoId}/url`);
    await t.db.update(attachments).set({ visibleToCustomer: false }).where(eq(attachments.id, d.photoId));
    expect((await open(link.url)).statusCode).toBe(404);
  });

  it('limits requests with invalid tokens per IP', async () => {
    let limited = 0;
    for (let i = 0; i < 125; i++) {
      const res = await open('/api/v1/files/nope', '10.9.9.9');
      if (res.statusCode === 429) limited += 1;
    }
    expect(limited).toBeGreaterThan(0);
  });
});

describe('resolveFileUrl with a minted link', () => {
  it('builds the absolute URL the native apps use', async () => {
    const owner = await t.staff('owner');
    const d = await fixture();
    const link = await mint(owner, `/api/v1/team/attachments/${d.photoId}/url`);
    const absolute = resolveFileUrl(link.url, 'https://api.iasflorida.com');
    expect(absolute.startsWith('https://api.iasflorida.com/api/v1/files/')).toBe(true);
    expect(verifyFileToken(t.config.APP_HMAC_KEY, tokenOf(absolute)).ok).toBe(true);
  });
});
