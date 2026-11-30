/**
 * Client app: the customer's visits and photos. Always scoped to the
 * signed-in customer; another customer's data is a 404; staff-only fields
 * never appear.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Page, PortalVisitDetailDto, PortalVisitDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { attachments, findings, jobEvents } from '../../db/schema';
import { seedEquipment, seedJob, seedScheduledJob } from './test-utils';
import type * as NotificationsService from '../notifications/service';

vi.mock('../notifications/service', async (importOriginal) => ({
  ...(await importOriginal<typeof NotificationsService>()),
  notify: vi.fn(async () => undefined),
}));

const API = '/api/v1/portal';

let t: TestContext;
let tech: TestActor;
let customer: { id: string; propertyId: string };
let otherCustomer: { id: string; propertyId: string };
let me: TestActor;
let stranger: TestActor;

beforeAll(async () => {
  t = await setupTestApp();
});
afterAll(async () => t.close());
beforeEach(async () => {
  await t.reset();
  tech = await t.staff('technician', { name: 'Carlos Pérez' });
  customer = await t.customer();
  otherCustomer = await t.customer();
  me = await t.portalUser(customer.id);
  stranger = await t.portalUser(otherCustomer.id);
});

function get(actor: TestActor | null, url: string) {
  return t.app.inject({ method: 'GET', url: `${API}${url}`, headers: actor?.headers ?? {} });
}

async function storedPhoto(
  jobId: string,
  customerId: string,
  values: Partial<typeof attachments.$inferInsert> = {},
) {
  const id = crypto.randomUUID();
  const storageKey = `jobs/${jobId}/${id}.jpg`;
  const thumbStorageKey = `jobs/${jobId}/${id}_thumb.jpg`;
  await t.app.deps.storage.put(storageKey, Buffer.from('full'), 'image/jpeg');
  await t.app.deps.storage.put(thumbStorageKey, Buffer.from('thumb'), 'image/jpeg');
  const [row] = await t.db
    .insert(attachments)
    .values({
      id,
      ownerType: 'job',
      ownerId: jobId,
      customerId,
      jobId,
      storageKey,
      thumbStorageKey,
      contentType: 'image/jpeg',
      byteSize: 4,
      sha256: 'x',
      caption: 'Clean coil',
      uploadedByStaffId: tech.id,
      ...values,
    })
    .returning();
  return row!;
}

describe('GET /visits', () => {
  it('lists upcoming visits soonest first and past visits newest first, without staff-only fields', async () => {
    const later = await seedScheduledJob(t.db, customer, '2027-02-10T14:00:00.000Z', [tech.id], {
      internalNotes: 'Customer is difficult',
      description: 'Check the breaker panel',
    });
    const sooner = await seedScheduledJob(t.db, customer, '2027-02-01T14:00:00.000Z', [tech.id]);
    const undated = await seedJob(t.db, customer);
    const older = await seedJob(t.db, customer, {
      status: 'completed',
      completedAt: new Date('2026-10-01T15:00:00Z'),
    });
    const newer = await seedJob(t.db, customer, {
      status: 'canceled',
      canceledAt: new Date('2026-11-01T15:00:00Z'),
      cancelReason: 'Customer never answers',
    });
    await seedScheduledJob(t.db, otherCustomer, '2027-02-01T14:00:00.000Z', [tech.id]);

    const upcoming = await get(me, '/visits');
    expect(upcoming.statusCode).toBe(200);
    const page = upcoming.json<Page<PortalVisitDto>>();
    expect(page.items.map((v) => v.id)).toEqual([sooner.id, later.id, undated.id]);
    expect(page.items[1]).toEqual({
      id: later.id,
      number: later.number,
      displayNumber: `J-${later.number}`,
      type: 'service_call',
      status: 'scheduled',
      emergency: false,
      summary: later.summary,
      window: { start: '2027-02-10T14:00:00.000Z', end: '2027-02-10T16:00:00.000Z' },
      technicians: [{ firstName: 'Carlos' }],
      property: expect.objectContaining({ id: customer.propertyId, city: 'Miami' }),
      completedAt: null,
      canceledAt: null,
    });
    const raw = upcoming.body;
    expect(raw).not.toContain('Customer is difficult');
    expect(raw).not.toContain('breaker panel');
    expect(raw).not.toContain('accessNotes');

    const past = await get(me, '/visits?scope=past');
    const pastItems = past.json<Page<PortalVisitDto>>().items;
    expect(pastItems.map((v) => v.id)).toEqual([newer.id, older.id]);
    expect(past.body).not.toContain('never answers');
  });

  it('paginates with a cursor', async () => {
    for (let day = 1; day <= 5; day++) {
      await seedScheduledJob(t.db, customer, `2027-02-0${day}T14:00:00.000Z`, [tech.id]);
    }
    const first = (await get(me, '/visits?limit=2')).json<Page<PortalVisitDto>>();
    const second = (await get(me, `/visits?limit=2&cursor=${first.nextCursor}`)).json<
      Page<PortalVisitDto>
    >();
    const third = (await get(me, `/visits?limit=2&cursor=${second.nextCursor}`)).json<
      Page<PortalVisitDto>
    >();
    const starts = [...first.items, ...second.items, ...third.items].map((v) =>
      v.window!.start.slice(0, 10),
    );
    expect(starts).toEqual(['2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05']);
    expect(third.nextCursor).toBeNull();
  });

  it('validates and requires an approved client account', async () => {
    expect((await get(me, '/visits?scope=everything')).statusCode).toBe(400);
    expect((await get(null, '/visits')).statusCode).toBe(401);
    const pending = await t.portalUser(null);
    expect((await get(pending, '/visits')).statusCode).toBe(403);
    // Staff sessions are not client sessions.
    expect((await get(tech, '/visits')).statusCode).toBe(401);
  });
});

describe('GET /visits/:id', () => {
  it('shows the customer-visible detail only', async () => {
    const job = await seedScheduledJob(t.db, customer, '2027-02-01T14:00:00.000Z', [tech.id], {
      status: 'completed',
      completedAt: new Date('2027-02-01T16:00:00Z'),
      workSummary: 'Cleaned the drain line',
      internalNotes: 'Owner owes from last time',
    });
    const unit = await seedEquipment(t.db, customer.propertyId, {
      name: 'Hallway AC',
      notes: 'Staff-only equipment note',
    });
    const [shown] = await t.db
      .insert(findings)
      .values({
        jobId: job.id,
        equipmentId: unit.id,
        overall: 'attention',
        checklist: [{ item: 'filter', result: 'attention', note: 'Dirty' }],
        readings: { suction_psi: 120 },
        notes: 'Change filter monthly',
      })
      .returning();
    const [hidden] = await t.db
      .insert(findings)
      .values({
        jobId: job.id,
        overall: 'repair',
        notes: 'Hidden finding',
        visibleToCustomer: false,
      })
      .returning();
    await t.db.insert(jobEvents).values([
      { jobId: job.id, type: 'created', at: new Date('2027-01-20T10:00:00Z') },
      {
        jobId: job.id,
        type: 'en_route',
        at: new Date('2027-02-01T13:40:00Z'),
        staffUserId: tech.id,
        latitude: 25.7,
      },
      { jobId: job.id, type: 'started', at: new Date('2027-02-01T14:05:00Z') },
      { jobId: job.id, type: 'note', at: new Date('2027-02-01T14:10:00Z'), note: 'Internal note' },
      { jobId: job.id, type: 'completed', at: new Date('2027-02-01T16:00:00Z') },
    ]);
    const visible = await storedPhoto(job.id, customer.id);
    await storedPhoto(job.id, customer.id, { visibleToCustomer: false, caption: 'Private photo' });
    const onHiddenFinding = await storedPhoto(job.id, customer.id, {
      ownerType: 'finding',
      ownerId: hidden!.id,
      caption: 'Hidden finding photo',
    });
    const onShownFinding = await storedPhoto(job.id, customer.id, {
      ownerType: 'finding',
      ownerId: shown!.id,
      equipmentId: unit.id,
    });

    const res = await get(me, `/visits/${job.id}`);
    expect(res.statusCode).toBe(200);
    const visit = res.json<PortalVisitDetailDto>();
    expect(visit).toMatchObject({
      id: job.id,
      status: 'completed',
      workSummary: 'Cleaned the drain line',
      timeline: [
        { type: 'en_route', at: '2027-02-01T13:40:00.000Z' },
        { type: 'started', at: '2027-02-01T14:05:00.000Z' },
        { type: 'completed', at: '2027-02-01T16:00:00.000Z' },
      ],
      findings: [
        {
          id: shown!.id,
          equipment: { id: unit.id, name: 'Hallway AC', type: 'split_system' },
          overall: 'attention',
          checklist: [{ item: 'filter', result: 'attention', note: 'Dirty' }],
          readings: { suction_psi: 120 },
          notes: 'Change filter monthly',
        },
      ],
    });
    expect(visit.photos.map((p) => p.id).sort()).toEqual([visible.id, onShownFinding.id].sort());
    expect(visit.photos.find((p) => p.id === visible.id)).toMatchObject({
      url: `/portal/attachments/${visible.id}/file`,
      thumbUrl: `/portal/attachments/${visible.id}/file?size=thumb`,
    });
    for (const secret of [
      'Owner owes',
      'Hidden finding',
      'Private photo',
      'Internal note',
      'Staff-only equipment note',
      'latitude',
    ]) {
      expect(res.body).not.toContain(secret);
    }
    expect(visit.photos.find((p) => p.id === onHiddenFinding.id)).toBeUndefined();
  });

  it('is a 404 for another customer’s visit', async () => {
    const theirs = await seedScheduledJob(t.db, otherCustomer, '2027-02-01T14:00:00.000Z', [
      tech.id,
    ]);
    expect((await get(me, `/visits/${theirs.id}`)).statusCode).toBe(404);
    expect((await get(stranger, `/visits/${theirs.id}`)).statusCode).toBe(200);
    expect((await get(me, '/visits/not-a-uuid')).statusCode).toBe(400);
    expect((await get(null, `/visits/${theirs.id}`)).statusCode).toBe(401);
  });
});

describe('GET /attachments/:id/file (portal)', () => {
  it('serves the customer’s visible photos, full or thumbnail', async () => {
    const job = await seedJob(t.db, customer, { status: 'completed' });
    const photo = await storedPhoto(job.id, customer.id);
    const full = await get(me, `/attachments/${photo.id}/file`);
    expect(full.statusCode).toBe(200);
    expect(full.headers['content-type']).toBe('image/jpeg');
    expect(full.headers['cache-control']).toContain('private');
    expect(full.rawPayload.toString()).toBe('full');
    expect((await get(me, `/attachments/${photo.id}/file?size=thumb`)).rawPayload.toString()).toBe(
      'thumb',
    );
  });

  it('is a 404 for hidden photos, photos on hidden findings and other customers’ files', async () => {
    const job = await seedJob(t.db, customer, { status: 'completed' });
    const hiddenPhoto = await storedPhoto(job.id, customer.id, { visibleToCustomer: false });
    const [hiddenFinding] = await t.db
      .insert(findings)
      .values({ jobId: job.id, visibleToCustomer: false })
      .returning();
    const behindFinding = await storedPhoto(job.id, customer.id, {
      ownerType: 'finding',
      ownerId: hiddenFinding!.id,
    });
    const theirJob = await seedJob(t.db, otherCustomer, { status: 'completed' });
    const theirPhoto = await storedPhoto(theirJob.id, otherCustomer.id);

    expect((await get(me, `/attachments/${hiddenPhoto.id}/file`)).statusCode).toBe(404);
    expect((await get(me, `/attachments/${behindFinding.id}/file`)).statusCode).toBe(404);
    expect((await get(me, `/attachments/${theirPhoto.id}/file`)).statusCode).toBe(404);
    expect((await get(stranger, `/attachments/${theirPhoto.id}/file`)).statusCode).toBe(200);
    expect((await get(null, `/attachments/${theirPhoto.id}/file`)).statusCode).toBe(401);
    expect(
      (await get(me, '/attachments/00000000-0000-4000-8000-000000000000/file')).statusCode,
    ).toBe(404);
  });
});
