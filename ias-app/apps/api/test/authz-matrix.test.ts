/**
 * Cross-module authorization matrix (backend security review).
 *
 * Routes are enumerated from the running app (printRoutes), so a route added
 * later without a guard fails here:
 *   - every team route: anonymous, customer sessions and password-only staff
 *     sessions (two-step pending) are refused;
 *   - every portal route: anonymous and staff sessions are refused, pending
 *     sign-ups get 403, disabled accounts 401;
 *   - a customer using another customer's ids gets 404 and never sees their data in lists;
 *   - a technician reaching a job that isn't assigned to them gets 404;
 *   - dispatchers (and technicians) never receive a cost or margin field.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  attachments,
  equipment,
  estimateLines,
  estimateOptions,
  estimates,
  findings,
  invoiceLines,
  invoices,
  jobAssignments,
  jobs,
  memberships,
  priceBookItems,
  pushDevices,
  savedPaymentMethods,
  serviceRequests,
  sessions,
} from '../src/db/schema';
import { randomToken, sha256Hex } from '../src/lib/crypto';
import { SIGNATURE_PNG } from '../src/modules/estimates/testing';
import { multipart, pngImage } from '../src/modules/jobs/test-utils';
import { setupTestApp, type TestActor, type TestContext } from './helpers';

let t: TestContext;
let routes: Route[];

beforeAll(async () => {
  t = await setupTestApp();
  routes = listRoutes(t.app);
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

// ---------------------------------------------------------------------------
// Route enumeration
// ---------------------------------------------------------------------------

interface Route {
  method: string;
  url: string;
}

/** Every (method, path) the app serves, parsed from Fastify's route tree (HEAD left out). */
function listRoutes(app: FastifyInstance): Route[] {
  const out: Route[] = [];
  const stack: string[] = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const match = /^((?:│ {3}| {4})*)(?:├── |└── )(.*)$/.exec(line);
    if (!match) continue;
    const depth = match[1]!.length / 4;
    let segment = match[2]!;
    let methods: string[] = [];
    const withMethods = /^(.*) \(([A-Z, ]+)\)$/.exec(segment);
    if (withMethods) {
      segment = withMethods[1]!;
      methods = withMethods[2]!.split(', ');
    }
    stack.length = depth;
    const path = (depth > 0 ? stack[depth - 1]! : '') + segment;
    stack[depth] = path;
    for (const method of methods) if (method !== 'HEAD') out.push({ method, url: path });
  }
  return out;
}

const PARAM_VALUES: Record<string, string> = {
  token: 'not-a-real-push-token',
  key: 'job_scheduled',
  channel: 'sms',
  language: 'en',
  file: 'invoices.csv',
};

/** Fills path parameters: `ids[name]` when given, else a fixed value or a random UUID. */
function fill(url: string, ids: Record<string, string> = {}): string {
  return url.replace(/:([A-Za-z]+)/g, (_m, name: string) => ids[name] ?? PARAM_VALUES[name] ?? randomUUID());
}

const team = () => routes.filter((r) => r.url.startsWith('/api/v1/team/'));
const portal = () => routes.filter((r) => r.url.startsWith('/api/v1/portal/'));

let addressCounter = 0;
/** A fresh client address per anonymous request, so the per-IP global limit never interferes. */
const nextAddress = () => {
  addressCounter += 1;
  return `10.200.${Math.floor(addressCounter / 250)}.${(addressCounter % 250) + 1}`;
};

function request(route: Route, headers: Record<string, string> = {}, url = fill(route.url)): InjectOptions {
  const hasBody = route.method === 'POST' || route.method === 'PUT' || route.method === 'PATCH';
  return {
    method: route.method as InjectOptions['method'],
    url,
    remoteAddress: nextAddress(),
    headers: { ...headers, ...(hasBody ? { 'content-type': 'application/json' } : {}) },
    ...(hasBody ? { payload: '{}' } : {}),
  };
}

async function statusesFor(list: Route[], headers: Record<string, string> = {}) {
  const out: { route: string; status: number; code: string | undefined }[] = [];
  for (const route of list) {
    const res = await t.app.inject(request(route, headers));
    let code: string | undefined;
    try {
      code = (res.json() as { error?: { code?: string } }).error?.code;
    } catch {
      code = undefined;
    }
    out.push({ route: `${route.method} ${route.url}`, status: res.statusCode, code });
  }
  return out;
}

/** Inserts a staff session waiting for two-step verification. */
async function mfaPendingStaff(): Promise<TestActor> {
  const owner = await t.staff('owner');
  const token = randomToken();
  await t.db.insert(sessions).values({
    tokenHash: sha256Hex(token),
    subjectType: 'staff',
    subjectId: owner.id,
    mfaPending: true,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
  });
  return { id: owner.id, token, headers: { authorization: `Bearer ${token}` } };
}

// ---------------------------------------------------------------------------
// Every route needs the right kind of session
// ---------------------------------------------------------------------------

describe('route enumeration', () => {
  it('finds the team and portal routes', () => {
    expect(team().length).toBeGreaterThan(100);
    expect(portal().length).toBeGreaterThan(30);
  });
});

describe('team routes', () => {
  it('answer 401 to anonymous requests', async () => {
    const wrong = (await statusesFor(team())).filter((r) => r.status !== 401);
    expect(wrong).toEqual([]);
  });

  it('answer 401 to customer (portal) sessions', async () => {
    const c = await t.customer();
    const customer = await t.portalUser(c.id);
    const wrong = (await statusesFor(team(), customer.headers)).filter((r) => r.status !== 401);
    expect(wrong).toEqual([]);
  });

  it('answer 401 mfa_required to staff who only typed their password', async () => {
    const pending = await mfaPendingStaff();
    const wrong = (await statusesFor(team(), pending.headers)).filter(
      (r) => r.status !== 401 || r.code !== 'mfa_required',
    );
    expect(wrong).toEqual([]);
  });
});

describe('portal routes', () => {
  it('answer 401 to anonymous requests', async () => {
    const wrong = (await statusesFor(portal())).filter((r) => r.status !== 401);
    expect(wrong).toEqual([]);
  });

  it('answer 401 to staff sessions', async () => {
    const owner = await t.staff('owner');
    const wrong = (await statusesFor(portal(), owner.headers)).filter((r) => r.status !== 401);
    expect(wrong).toEqual([]);
  });

  it('answer 403 to sign-ups still waiting for approval', async () => {
    const pending = await t.portalUser(null);
    const wrong = (await statusesFor(portal(), pending.headers)).filter((r) => r.status !== 403);
    expect(wrong).toEqual([]);
  });

  it('answer 401 to disabled and deleted accounts', async () => {
    const c = await t.customer();
    const disabled = await t.portalUser(c.id, { status: 'disabled' });
    const deleted = await t.portalUser(c.id, { status: 'deleted', deletedAt: new Date() });
    for (const actor of [disabled, deleted]) {
      const wrong = (await statusesFor(portal(), actor.headers)).filter((r) => r.status !== 401);
      expect(wrong).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------
// Fixtures: one customer with a bit of everything
// ---------------------------------------------------------------------------

interface CustomerData {
  customerId: string;
  propertyId: string;
  line1: string;
  equipmentId: string;
  jobId: string;
  findingId: string;
  photoId: string;
  estimateId: string;
  optionId: string;
  lineId: string;
  invoiceId: string;
  membershipId: string;
  requestId: string;
  methodId: string;
  priceBookItemId: string;
}

async function customerWithEverything(technicianIds: string[] = []): Promise<CustomerData> {
  const c = await t.customer();
  const line1 = `${randomUUID().slice(0, 8)} Brickell Ave`;
  const { properties } = await import('../src/db/schema');
  await t.db.update(properties).set({ line1, accessNotes: 'Gate 4321' }).where(eq(properties.id, c.propertyId));
  const [unit] = await t.db
    .insert(equipment)
    .values({ propertyId: c.propertyId, type: 'split_system', name: 'Main AC', notes: 'INTERNAL equipment note' })
    .returning();
  const [job] = await t.db
    .insert(jobs)
    .values({
      customerId: c.id,
      propertyId: c.propertyId,
      type: 'service_call',
      status: 'in_progress',
      summary: 'No cooling',
      internalNotes: 'INTERNAL job note',
      scheduledStart: new Date('2026-12-01T15:00:00Z'),
      scheduledEnd: new Date('2026-12-01T17:00:00Z'),
      startedAt: new Date('2026-12-01T15:10:00Z'),
    })
    .returning();
  for (const [i, staffUserId] of technicianIds.entries()) {
    await t.db.insert(jobAssignments).values({ jobId: job!.id, staffUserId, isLead: i === 0 });
  }
  const [finding] = await t.db
    .insert(findings)
    .values({ jobId: job!.id, equipmentId: unit!.id, checklist: [{ item: 'Filter', result: 'ok' }] })
    .returning();
  const [photo] = await t.db
    .insert(attachments)
    .values({
      ownerType: 'job',
      ownerId: job!.id,
      customerId: c.id,
      jobId: job!.id,
      storageKey: `jobs/${job!.id}/${randomUUID()}.jpg`,
      contentType: 'image/jpeg',
      byteSize: 10,
      sha256: 'x',
    })
    .returning();
  const [item] = await t.db
    .insert(priceBookItems)
    .values({
      code: `CAP-${randomUUID().slice(0, 6)}`,
      name: 'Run capacitor',
      category: 'repair',
      unitPriceCents: 18_000,
      unitCostCents: 2_500,
    })
    .returning();
  const [estimate] = await t.db
    .insert(estimates)
    .values({
      customerId: c.id,
      propertyId: c.propertyId,
      jobId: job!.id,
      title: 'Replace capacitor',
      status: 'sent',
      sentAt: new Date(),
      validUntil: new Date(Date.now() + 14 * 24 * 3600_000),
      internalNotes: 'INTERNAL estimate note',
    })
    .returning();
  const [option] = await t.db
    .insert(estimateOptions)
    .values({ estimateId: estimate!.id, name: 'Option 1' })
    .returning();
  const [line] = await t.db
    .insert(estimateLines)
    .values({
      optionId: option!.id,
      priceBookItemId: item!.id,
      kind: 'material',
      description: 'Run capacitor',
      quantity: 1,
      unitPriceCents: 18_000,
      unitCostCents: 2_500,
    })
    .returning();
  const [invoice] = await t.db
    .insert(invoices)
    .values({
      customerId: c.id,
      propertyId: c.propertyId,
      jobId: job!.id,
      status: 'draft',
      itemsCents: 18_000,
      totalCents: 18_000,
      costCents: 2_500,
      internalNotes: 'INTERNAL invoice note',
    })
    .returning();
  await t.db.insert(invoiceLines).values({
    invoiceId: invoice!.id,
    kind: 'material',
    description: 'Run capacitor',
    quantity: 1,
    unitPriceCents: 18_000,
    unitCostCents: 2_500,
    amountCents: 18_000,
  });
  await t.db
    .update(invoices)
    .set({ status: 'open', issuedAt: new Date(), dueAt: new Date() })
    .where(eq(invoices.id, invoice!.id));
  const [membership] = await t.db
    .insert(memberships)
    .values({
      customerId: c.id,
      propertyId: c.propertyId,
      plan: 'deep_freeze',
      status: 'active',
      priceCents: 4900,
      visitsPerYear: 2,
      startedAt: new Date('2026-06-01T12:00:00Z'),
    })
    .returning();
  const [visitRequest] = await t.db
    .insert(serviceRequests)
    .values({ customerId: c.id, propertyId: c.propertyId, kind: 'repair', description: 'Noisy unit' })
    .returning();
  const [method] = await t.db
    .insert(savedPaymentMethods)
    .values({
      customerId: c.id,
      stripePaymentMethodId: `pm_${randomUUID().replace(/-/g, '')}`,
      type: 'card',
      brand: 'visa',
      last4: '4242',
      isDefault: true,
    })
    .returning();
  return {
    customerId: c.id,
    propertyId: c.propertyId,
    line1,
    equipmentId: unit!.id,
    jobId: job!.id,
    findingId: finding!.id,
    photoId: photo!.id,
    estimateId: estimate!.id,
    optionId: option!.id,
    lineId: line!.id,
    invoiceId: invoice!.id,
    membershipId: membership!.id,
    requestId: visitRequest!.id,
    methodId: method!.id,
    priceBookItemId: item!.id,
  };
}

// ---------------------------------------------------------------------------
// Customers only reach their own records
// ---------------------------------------------------------------------------

describe("a customer using another customer's ids", () => {
  it('gets 404 on every record route and never sees their data in lists', async () => {
    const victim = await customerWithEverything();
    await t.db.insert(pushDevices).values({
      subjectType: 'portal',
      subjectId: (await t.portalUser(victim.customerId)).id,
      platform: 'ios',
      token: 'victim-push-token',
    });
    const other = await t.customer();
    const attacker = await t.portalUser(other.id, { canApprove: true });
    const h = attacker.headers;
    const v = victim;
    // The QR sticker on the victim's unit (someone photographed it).
    await t.db.update(equipment).set({ qrToken: 'VXCTMQR23456' }).where(eq(equipment.id, v.equipmentId));

    const attempts: [InjectOptions['method'], string, unknown?][] = [
      ['GET', `/api/v1/portal/equipment/${v.equipmentId}`],
      ['GET', '/api/v1/portal/qr/VXCTMQR23456'],
      ['GET', `/api/v1/portal/estimates/${v.estimateId}`],
      ['GET', `/api/v1/portal/estimates/${v.estimateId}/pdf`],
      [
        'POST',
        `/api/v1/portal/estimates/${v.estimateId}/sign`,
        { optionId: v.optionId, signerName: 'Mallory', signaturePng: SIGNATURE_PNG },
      ],
      ['POST', `/api/v1/portal/estimates/${v.estimateId}/decline`, {}],
      ['GET', `/api/v1/portal/invoices/${v.invoiceId}`],
      ['GET', `/api/v1/portal/invoices/${v.invoiceId}/pdf`],
      ['POST', `/api/v1/portal/invoices/${v.invoiceId}/payment-intent`, {}],
      ['GET', `/api/v1/portal/visits/${v.jobId}`],
      ['GET', `/api/v1/portal/attachments/${v.photoId}/file`],
      ['GET', `/api/v1/portal/requests/${v.requestId}`],
      ['POST', `/api/v1/portal/requests/${v.requestId}/cancel`, {}],
      ['GET', `/api/v1/portal/memberships/${v.membershipId}`],
      ['POST', `/api/v1/portal/memberships/${v.membershipId}/cancel`, {}],
      ['PUT', `/api/v1/portal/memberships/${v.membershipId}/payment-method`, { paymentMethodId: v.methodId }],
      ['DELETE', `/api/v1/portal/payment-methods/${v.methodId}`],
      ['POST', '/api/v1/portal/autopay', { paymentMethodId: v.methodId, enabled: false }],
    ];
    const wrong: string[] = [];
    for (const [method, url, payload] of attempts) {
      const res = await t.app.inject({ method, url, headers: h, ...(payload !== undefined ? { payload: payload as object } : {}) });
      if (res.statusCode !== 404) wrong.push(`${method} ${url} -> ${res.statusCode}`);
    }
    expect(wrong).toEqual([]);

    // Their ids in a body: refused, nothing created for the attacker.
    const asked = await t.app.inject({
      method: 'POST',
      url: '/api/v1/portal/requests',
      headers: h,
      payload: { propertyId: v.propertyId, equipmentId: v.equipmentId, kind: 'repair', description: 'Fix it' },
    });
    expect([400, 404]).toContain(asked.statusCode);

    // Their push device is not removed by someone else.
    const unregister = await t.app.inject({
      method: 'DELETE',
      url: '/api/v1/portal/push-devices/victim-push-token',
      headers: h,
    });
    expect(unregister.statusCode).toBe(204);
    expect(await t.db.select().from(pushDevices).where(eq(pushDevices.token, 'victim-push-token'))).toHaveLength(1);

    // Nothing of theirs shows up in the attacker's own screens.
    const secrets = [
      v.customerId,
      v.propertyId,
      v.line1,
      v.equipmentId,
      v.jobId,
      v.photoId,
      v.estimateId,
      v.invoiceId,
      v.membershipId,
      v.requestId,
      v.methodId,
    ];
    const lists = [
      '/api/v1/portal/me',
      '/api/v1/portal/home',
      '/api/v1/portal/properties',
      '/api/v1/portal/estimates',
      '/api/v1/portal/invoices',
      '/api/v1/portal/visits?scope=upcoming',
      '/api/v1/portal/visits?scope=past',
      '/api/v1/portal/requests',
      '/api/v1/portal/memberships',
      '/api/v1/portal/payments',
      '/api/v1/portal/payment-methods',
    ];
    for (const url of lists) {
      const res = await t.app.inject({ method: 'GET', url, headers: h });
      expect(res.statusCode, url).toBe(200);
      for (const secret of secrets) expect(res.body, `${url} leaks ${secret}`).not.toContain(secret);
    }
  });

  it('own records never carry internal notes, access notes or costs', async () => {
    const mine = await customerWithEverything();
    const me = await t.portalUser(mine.customerId);
    const urls = [
      '/api/v1/portal/home',
      '/api/v1/portal/properties',
      `/api/v1/portal/equipment/${mine.equipmentId}`,
      `/api/v1/portal/estimates/${mine.estimateId}`,
      '/api/v1/portal/estimates',
      `/api/v1/portal/invoices/${mine.invoiceId}`,
      '/api/v1/portal/invoices',
      `/api/v1/portal/visits/${mine.jobId}`,
      '/api/v1/portal/visits?scope=upcoming',
    ];
    for (const url of urls) {
      const res = await t.app.inject({ method: 'GET', url, headers: me.headers });
      expect(res.statusCode, url).toBe(200);
      expect(res.body, url).not.toMatch(/INTERNAL|Gate 4321/);
      expect(sensitiveKeys(res.json()), url).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------
// Technicians only reach the jobs assigned to them
// ---------------------------------------------------------------------------

describe('a technician on a job that is not assigned to them', () => {
  it('gets 404 on the job and everything attached to it', async () => {
    const assigned = await t.staff('technician');
    const outsider = await t.staff('technician');
    const d = await customerWithEverything([assigned.id]);
    const h = outsider.headers;
    await t.db.update(equipment).set({ qrToken: 'VXCTMQR23456' }).where(eq(equipment.id, d.equipmentId));
    const photo = multipart([
      { name: 'photos', filename: 'a.png', contentType: 'image/png', data: await pngImage(40, 40) },
    ]);

    const attempts: [InjectOptions['method'], string, unknown?][] = [
      ['GET', `/api/v1/team/jobs/${d.jobId}`],
      ['GET', `/api/v1/team/jobs/${d.jobId}/timeline`],
      ['GET', `/api/v1/team/jobs/${d.jobId}/findings`],
      ['POST', `/api/v1/team/jobs/${d.jobId}/en-route`, {}],
      ['POST', `/api/v1/team/jobs/${d.jobId}/start`, {}],
      ['POST', `/api/v1/team/jobs/${d.jobId}/pause`, {}],
      ['POST', `/api/v1/team/jobs/${d.jobId}/resume`, {}],
      ['POST', `/api/v1/team/jobs/${d.jobId}/complete`, { workSummary: 'Done' }],
      ['POST', `/api/v1/team/jobs/${d.jobId}/equipment`, { type: 'split_system' }],
      ['POST', `/api/v1/team/equipment/${d.equipmentId}/qr`, {}],
      ['POST', `/api/v1/team/properties/${d.propertyId}/equipment-qr`, {}],
      ['GET', '/api/v1/team/qr/VXCTMQR23456'],
      ['POST', `/api/v1/team/jobs/${d.jobId}/findings`, { checklist: [{ item: 'Coil', result: 'ok' }] }],
      ['PATCH', `/api/v1/team/jobs/${d.jobId}/findings/${d.findingId}`, { notes: 'x' }],
      ['DELETE', `/api/v1/team/jobs/${d.jobId}/findings/${d.findingId}`],
      ['GET', `/api/v1/team/attachments/${d.photoId}/file`],
      ['PATCH', `/api/v1/team/attachments/${d.photoId}`, { caption: 'x' }],
      ['DELETE', `/api/v1/team/attachments/${d.photoId}`],
      ['GET', `/api/v1/team/estimates/${d.estimateId}`],
      ['PATCH', `/api/v1/team/estimates/${d.estimateId}`, { internalNotes: 'x' }],
      ['GET', `/api/v1/team/estimates/${d.estimateId}/pdf`],
      ['POST', `/api/v1/team/estimates/${d.estimateId}/duplicate`, {}],
      ['POST', `/api/v1/team/estimates/${d.estimateId}/options`, { name: 'Better' }],
      ['PATCH', `/api/v1/team/estimates/${d.estimateId}/options/${d.optionId}`, { name: 'x' }],
      [
        'POST',
        `/api/v1/team/estimates/${d.estimateId}/options/${d.optionId}/lines`,
        { priceBookItemId: d.priceBookItemId },
      ],
      ['PATCH', `/api/v1/team/estimates/${d.estimateId}/lines/${d.lineId}`, { quantity: 2 }],
      ['POST', `/api/v1/team/estimates/${d.estimateId}/send`, {}],
      [
        'POST',
        `/api/v1/team/estimates/${d.estimateId}/sign`,
        { optionId: d.optionId, signerName: 'Someone', signaturePng: SIGNATURE_PNG },
      ],
      ['POST', `/api/v1/team/estimates/${d.estimateId}/decline`, {}],
      ['POST', `/api/v1/team/estimates/${d.estimateId}/void`, {}],
      ['GET', `/api/v1/team/invoices/${d.invoiceId}`],
      ['GET', `/api/v1/team/invoices/${d.invoiceId}/pdf`],
      ['POST', `/api/v1/team/invoices/${d.invoiceId}/payment-intent`, {}],
      ['POST', `/api/v1/team/invoices/${d.invoiceId}/payments/offline`, { method: 'cash', amountCents: 100 }],
      ['GET', `/api/v1/team/payments?invoiceId=${d.invoiceId}`],
    ];
    const wrong: string[] = [];
    for (const [method, url, payload] of attempts) {
      const res = await t.app.inject({
        method,
        url,
        headers: h,
        ...(payload !== undefined ? { payload: payload as object } : {}),
      });
      if (res.statusCode !== 404) wrong.push(`${method} ${url} -> ${res.statusCode} ${res.body.slice(0, 120)}`);
    }
    const upload = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/jobs/${d.jobId}/photos`,
      headers: { ...h, ...photo.headers },
      payload: photo.payload,
    });
    if (upload.statusCode !== 404) wrong.push(`POST photos -> ${upload.statusCode}`);
    expect(wrong).toEqual([]);

    // Office-only routes are refused outright.
    for (const url of [`/api/v1/team/customers/${d.customerId}`, '/api/v1/team/jobs', '/api/v1/team/customers']) {
      const res = await t.app.inject({ method: 'GET', url, headers: h });
      expect(res.statusCode, url).toBe(403);
    }

    // Lists and the calendar leave the job out.
    for (const url of [
      `/api/v1/team/estimates?jobId=${d.jobId}`,
      `/api/v1/team/invoices?jobId=${d.jobId}`,
      `/api/v1/team/calendar?from=2026-11-30T00:00:00.000Z&to=2026-12-03T00:00:00.000Z&technicianId=${assigned.id}`,
      '/api/v1/team/my/jobs?date=2026-12-01',
      '/api/v1/team/dashboard',
    ]) {
      const res = await t.app.inject({ method: 'GET', url, headers: h });
      expect(res.statusCode, url).toBe(200);
      for (const id of [d.jobId, d.estimateId, d.invoiceId]) expect(res.body, url).not.toContain(id);
    }

    // The assigned technician does reach it (the fixture is valid).
    const ok = await t.app.inject({ method: 'GET', url: `/api/v1/team/jobs/${d.jobId}`, headers: assigned.headers });
    expect(ok.statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// Costs and margins are owner-only
// ---------------------------------------------------------------------------

/** Keys anywhere in a JSON value that look like a cost or a margin. */
function sensitiveKeys(value: unknown, out: string[] = [], path = '$'): string[] {
  if (Array.isArray(value)) value.forEach((v, i) => sensitiveKeys(v, out, `${path}[${i}]`));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (/cost|margin/i.test(k)) out.push(`${path}.${k}`);
      sensitiveKeys(v, out, `${path}.${k}`);
    }
  }
  return out;
}

const QUERIES: Record<string, string> = {
  '/api/v1/team/calendar': 'from=2026-11-30T00:00:00.000Z&to=2026-12-03T00:00:00.000Z',
  '/api/v1/team/my/jobs': 'date=2026-12-01',
  '/api/v1/team/customers/duplicates': 'phone=%2B13055551001',
};

/** GETs every readable team route with real ids and returns the JSON bodies that came back 200. */
async function readEverything(actor: TestActor, d: CustomerData, staffId: string) {
  const ids: Record<string, Record<string, string>> = {
    customers: { id: d.customerId },
    properties: { id: d.propertyId },
    equipment: { id: d.equipmentId },
    jobs: { id: d.jobId },
    estimates: { id: d.estimateId },
    invoices: { id: d.invoiceId },
    memberships: { id: d.membershipId },
    pricebook: { id: d.priceBookItemId },
    requests: { id: d.requestId },
    attachments: { id: d.photoId },
    payments: { id: d.invoiceId },
    staff: { id: staffId },
  };
  const queries: Record<string, string> = {
    ...QUERIES,
    '/api/v1/team/notifications': `customerId=${d.customerId}`,
    '/api/v1/team/payments': `invoiceId=${d.invoiceId}`,
  };
  const bodies: { url: string; body: unknown }[] = [];
  for (const route of team().filter((r) => r.method === 'GET')) {
    const resource = route.url.split('/')[4] ?? '';
    let url = fill(route.url, ids[resource] ?? {});
    if (queries[route.url]) url += `?${queries[route.url]}`;
    const res = await t.app.inject({ method: 'GET', url, headers: actor.headers });
    if (res.statusCode === 200 && String(res.headers['content-type']).includes('json')) {
      bodies.push({ url, body: res.json() });
    }
    expect(res.statusCode, url).toBeLessThan(500);
  }
  return bodies;
}

describe('costs and margins', () => {
  it('are never in a dispatcher response', async () => {
    const dispatcher = await t.staff('dispatcher');
    const d = await customerWithEverything();
    const bodies = await readEverything(dispatcher, d, dispatcher.id);
    const reached = bodies.map((b) => b.url);
    for (const must of [
      `/api/v1/team/customers/${d.customerId}`,
      `/api/v1/team/customers/${d.customerId}/history`,
      `/api/v1/team/jobs/${d.jobId}`,
      `/api/v1/team/estimates/${d.estimateId}`,
      `/api/v1/team/invoices/${d.invoiceId}`,
      `/api/v1/team/pricebook/${d.priceBookItemId}`,
      '/api/v1/team/pricebook',
      '/api/v1/team/invoices',
      '/api/v1/team/estimates',
      '/api/v1/team/dashboard',
    ]) {
      expect(reached).toContain(must);
    }
    const leaks = bodies.flatMap((b) => sensitiveKeys(b.body).map((k) => `${b.url} ${k}`));
    expect(leaks).toEqual([]);

    // Writes answer with the same mappers: a line copied from the price book carries no cost.
    const [draft] = await t.db
      .insert(estimates)
      .values({ customerId: d.customerId, propertyId: d.propertyId, title: 'Draft' })
      .returning();
    const [option] = await t.db.insert(estimateOptions).values({ estimateId: draft!.id, name: 'A' }).returning();
    const added = await t.app.inject({
      method: 'POST',
      url: `/api/v1/team/estimates/${draft!.id}/options/${option!.id}/lines`,
      headers: dispatcher.headers,
      payload: { priceBookItemId: d.priceBookItemId },
    });
    expect(added.statusCode).toBe(201);
    expect(sensitiveKeys(added.json())).toEqual([]);

    // Exports are owner-only.
    for (const url of ['/api/v1/team/reports/export/invoices.csv', '/api/v1/team/pricebook/export.csv']) {
      const res = await t.app.inject({ method: 'GET', url, headers: dispatcher.headers });
      expect(res.statusCode, url).toBe(403);
    }
  });

  it('are never in a technician response, even on their own job', async () => {
    const tech = await t.staff('technician');
    const d = await customerWithEverything([tech.id]);
    const bodies = await readEverything(tech, d, tech.id);
    expect(bodies.map((b) => b.url)).toEqual(
      expect.arrayContaining([
        `/api/v1/team/jobs/${d.jobId}`,
        `/api/v1/team/estimates/${d.estimateId}`,
        `/api/v1/team/invoices/${d.invoiceId}`,
        '/api/v1/team/pricebook',
      ]),
    );
    const leaks = bodies.flatMap((b) => sensitiveKeys(b.body).map((k) => `${b.url} ${k}`));
    expect(leaks).toEqual([]);
  });

  it('are in the owner responses (the fixtures do carry costs)', async () => {
    const owner = await t.staff('owner');
    const d = await customerWithEverything();
    for (const url of [`/api/v1/team/invoices/${d.invoiceId}`, `/api/v1/team/pricebook/${d.priceBookItemId}`, `/api/v1/team/estimates/${d.estimateId}`]) {
      const res = await t.app.inject({ method: 'GET', url, headers: owner.headers });
      expect(res.statusCode, url).toBe(200);
      expect(sensitiveKeys(res.json()).length, url).toBeGreaterThan(0);
    }
  });
});
