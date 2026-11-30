/**
 * On-site work: equipment, findings, photo uploads (verified, rotated,
 * metadata stripped), file downloads, captions and deletion.
 */
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentDto, FindingDto, JobDetailDto, JobEquipmentDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { buildApp } from '../../app';
import { attachments, auditLog, equipment, findings, jobs } from '../../db/schema';
import type { Storage } from '../../lib/storage';
import {
  jpegWithExif,
  multipart,
  pngImage,
  seedEquipment,
  seedJob,
  seedScheduledJob,
  type FormPart,
} from './test-utils';
import type * as NotificationsService from '../notifications/service';

vi.mock('../notifications/service', async (importOriginal) => ({
  ...(await importOriginal<typeof NotificationsService>()),
  notify: vi.fn(async () => undefined),
}));

const API = '/api/v1/team';
const WED_8AM = '2027-01-20T13:00:00.000Z';

let t: TestContext;
let dispatcher: TestActor;
let tech: TestActor;
let tech2: TestActor;
let customer: { id: string; propertyId: string };

beforeAll(async () => {
  t = await setupTestApp();
});
afterAll(async () => t.close());
beforeEach(async () => {
  await t.reset();
  dispatcher = await t.staff('dispatcher');
  tech = await t.staff('technician', { name: 'Carlos Pérez' });
  tech2 = await t.staff('technician', { name: 'Ana Gómez' });
  customer = await t.customer();
});

function req(
  actor: TestActor | null,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  payload?: Record<string, unknown>,
) {
  return t.app.inject({
    method,
    url: `${API}${url}`,
    headers: actor?.headers ?? {},
    ...(payload ? { payload } : {}),
  });
}

function upload(actor: TestActor | null, jobId: string, parts: FormPart[]) {
  const form = multipart(parts);
  return t.app.inject({
    method: 'POST',
    url: `${API}/jobs/${jobId}/photos`,
    headers: { ...(actor?.headers ?? {}), ...form.headers },
    payload: form.payload,
  });
}

const photoPart = (data: Buffer, filename = 'photo.jpg', contentType = 'image/jpeg'): FormPart => ({
  name: 'photos',
  filename,
  contentType,
  data,
});

describe('POST /jobs/:id/equipment', () => {
  it('adds equipment at the job’s address with the CRM validation', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const res = await req(tech, 'POST', `/jobs/${job.id}/equipment`, {
      type: 'split_system',
      name: 'Upstairs AC',
      brand: 'Trane',
      model: '4TTR4036',
      serial: 'ABC123',
      tonnage: 3,
      seer: 16,
      refrigerant: 'R-410A',
      installDate: '2018-06-01',
      propertyId: 'ignored',
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<JobEquipmentDto>();
    expect(body).toMatchObject({
      propertyId: customer.propertyId,
      brand: 'Trane',
      tonnage: 3,
      status: 'active',
    });

    const invalid = await req(tech, 'POST', `/jobs/${job.id}/equipment`, {
      type: 'warp_drive',
      tonnage: 0.1,
    });
    expect(invalid.statusCode).toBe(400);
    expect(Object.keys(invalid.json().error.fields)).toEqual(
      expect.arrayContaining(['type', 'tonnage']),
    );
  });

  it('updates equipment that is at the address, and only that', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const unit = await seedEquipment(t.db, customer.propertyId, { installDate: '2018-06-01' });
    const res = await req(tech, 'POST', `/jobs/${job.id}/equipment`, {
      equipmentId: unit.id,
      serial: 'NEW-SERIAL',
      filterSize: '20x25x1',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<JobEquipmentDto>()).toMatchObject({
      id: unit.id,
      serial: 'NEW-SERIAL',
      filterSize: '20x25x1',
      brand: 'Carrier',
    });

    const badWarranty = await req(tech, 'POST', `/jobs/${job.id}/equipment`, {
      equipmentId: unit.id,
      warrantyExpires: '2010-01-01',
    });
    expect(badWarranty.statusCode).toBe(400);
    expect(
      (await req(tech, 'POST', `/jobs/${job.id}/equipment`, { equipmentId: unit.id })).statusCode,
    ).toBe(400);

    const other = await t.customer();
    const elsewhere = await seedEquipment(t.db, other.propertyId);
    expect(
      (
        await req(tech, 'POST', `/jobs/${job.id}/equipment`, {
          equipmentId: elsewhere.id,
          serial: 'x',
        })
      ).statusCode,
    ).toBe(404);
    const [untouched] = await t.db.select().from(equipment).where(eq(equipment.id, elsewhere.id));
    expect(untouched!.serial).toBeNull();
  });

  it('is only for staff on the job while it is open', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const body = { type: 'mini_split' };
    expect((await req(tech2, 'POST', `/jobs/${job.id}/equipment`, body)).statusCode).toBe(404);
    expect((await req(null, 'POST', `/jobs/${job.id}/equipment`, body)).statusCode).toBe(401);
    expect((await req(dispatcher, 'POST', `/jobs/${job.id}/equipment`, body)).statusCode).toBe(201);
    const done = await seedJob(t.db, customer, { status: 'completed' }, [tech.id]);
    expect((await req(tech, 'POST', `/jobs/${done.id}/equipment`, body)).statusCode).toBe(409);
  });
});

describe('findings', () => {
  it('creates, lists, updates and deletes findings; overall follows the worst item', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id], {
      status: 'in_progress',
    });
    const unit = await seedEquipment(t.db, customer.propertyId);
    const created = await req(tech, 'POST', `/jobs/${job.id}/findings`, {
      equipmentId: unit.id,
      checklist: [
        { item: 'filter', result: 'attention', note: 'Very dirty' },
        { item: 'capacitor', result: 'ok' },
        { item: 'drain_line_pan', result: 'ok', note: '' },
      ],
      readings: { suction_psi: 118, supply_temp_f: 55, notes: 'steady' },
      notes: 'Recommend filter change every month',
    });
    expect(created.statusCode).toBe(201);
    const finding = created.json<FindingDto>();
    expect(finding).toMatchObject({
      jobId: job.id,
      equipmentId: unit.id,
      overall: 'attention',
      visibleToCustomer: true,
      createdById: tech.id,
      readings: { suction_psi: 118, supply_temp_f: 55, notes: 'steady' },
    });
    expect(finding.checklist).toEqual([
      { item: 'filter', result: 'attention', note: 'Very dirty' },
      { item: 'capacitor', result: 'ok' },
      { item: 'drain_line_pan', result: 'ok' },
    ]);

    const updated = await req(tech, 'PATCH', `/jobs/${job.id}/findings/${finding.id}`, {
      checklist: [{ item: 'compressor_amps', result: 'repair' }],
      visibleToCustomer: false,
    });
    expect(updated.json<FindingDto>()).toMatchObject({
      overall: 'repair',
      visibleToCustomer: false,
    });

    const explicit = await req(tech, 'PATCH', `/jobs/${job.id}/findings/${finding.id}`, {
      overall: 'ok',
    });
    expect(explicit.json<FindingDto>().overall).toBe('ok');

    const list = await req(tech, 'GET', `/jobs/${job.id}/findings`);
    expect(list.json<{ items: FindingDto[] }>().items.map((f) => f.id)).toEqual([finding.id]);

    const detail = await req(tech, 'GET', `/jobs/${job.id}`);
    expect(detail.json<JobDetailDto>().findings).toHaveLength(1);

    expect((await req(tech, 'DELETE', `/jobs/${job.id}/findings/${finding.id}`)).statusCode).toBe(
      204,
    );
    expect(await t.db.select().from(findings)).toHaveLength(0);
    expect((await req(tech, 'DELETE', `/jobs/${job.id}/findings/${finding.id}`)).statusCode).toBe(
      404,
    );
  });

  it('validates input, equipment at the address and the finding’s job', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const other = await t.customer();
    const elsewhere = await seedEquipment(t.db, other.propertyId);
    const bad = await req(tech, 'POST', `/jobs/${job.id}/findings`, {
      checklist: [{ item: '', result: 'meh' }],
    });
    expect(bad.statusCode).toBe(400);
    const wrongUnit = await req(tech, 'POST', `/jobs/${job.id}/findings`, {
      equipmentId: elsewhere.id,
    });
    expect(wrongUnit.statusCode).toBe(400);
    expect(wrongUnit.json().error.fields.equipmentId).toBeDefined();
    expect(
      (await req(tech, 'PATCH', `/jobs/${job.id}/findings/${job.id}`, { overall: 'ok' }))
        .statusCode,
    ).toBe(404);
    expect((await req(tech, 'PATCH', `/jobs/${job.id}/findings/${job.id}`, {})).statusCode).toBe(
      400,
    );

    const otherJob = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const created = await req(tech, 'POST', `/jobs/${otherJob.id}/findings`, {});
    expect(created.json<FindingDto>().overall).toBe('ok');
    expect(
      (
        await req(tech, 'PATCH', `/jobs/${job.id}/findings/${created.json<FindingDto>().id}`, {
          overall: 'ok',
        })
      ).statusCode,
    ).toBe(404);
  });

  it('keeps technicians to their open jobs; the office can still correct closed ones', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    expect((await req(tech2, 'POST', `/jobs/${job.id}/findings`, {})).statusCode).toBe(404);
    expect((await req(tech2, 'GET', `/jobs/${job.id}/findings`)).statusCode).toBe(404);
    expect((await req(null, 'GET', `/jobs/${job.id}/findings`)).statusCode).toBe(401);

    const done = await seedJob(t.db, customer, { status: 'completed' }, [tech.id]);
    expect((await req(tech, 'POST', `/jobs/${done.id}/findings`, {})).statusCode).toBe(409);
    expect((await req(dispatcher, 'POST', `/jobs/${done.id}/findings`, {})).statusCode).toBe(201);
    const canceled = await seedJob(t.db, customer, { status: 'canceled' }, [tech.id]);
    expect((await req(dispatcher, 'POST', `/jobs/${canceled.id}/findings`, {})).statusCode).toBe(
      409,
    );
  });
});

describe('POST /jobs/:id/photos', () => {
  it('stores a cleaned, upright JPEG and a thumbnail; strips EXIF and GPS', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id], {
      status: 'in_progress',
    });
    const unit = await seedEquipment(t.db, customer.propertyId);
    const original = await jpegWithExif(400, 200, 6);
    const before = await sharp(original).metadata();
    expect(before.exif?.toString('latin1')).toContain('SecretCam');

    const res = await upload(tech, job.id, [
      { name: 'caption', value: 'Data plate' },
      photoPart(original),
      { name: 'equipmentId', value: unit.id },
      { name: 'visibleToCustomer', value: 'false' },
    ]);
    expect(res.statusCode).toBe(201);
    const [photo] = res.json<{ items: AttachmentDto[] }>().items;
    expect(photo).toMatchObject({
      jobId: job.id,
      equipmentId: unit.id,
      findingId: null,
      caption: 'Data plate',
      visibleToCustomer: false,
      contentType: 'image/jpeg',
      width: 200,
      height: 400,
      uploadedByStaffId: tech.id,
      url: `/team/attachments/${photo!.id}/file`,
      thumbUrl: `/team/attachments/${photo!.id}/file?size=thumb`,
    });

    const [row] = await t.db.select().from(attachments).where(eq(attachments.id, photo!.id));
    expect(row).toMatchObject({
      ownerType: 'job',
      ownerId: job.id,
      customerId: customer.id,
      storageKey: `jobs/${job.id}/${photo!.id}.jpg`,
      thumbStorageKey: `jobs/${job.id}/${photo!.id}_thumb.jpg`,
    });

    const full = await req(tech, 'GET', `/attachments/${photo!.id}/file`);
    expect(full.statusCode).toBe(200);
    expect(full.headers['content-type']).toBe('image/jpeg');
    expect(full.headers['cache-control']).toContain('private');
    const bytes = full.rawPayload;
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(row!.sha256);
    expect(bytes.length).toBe(row!.byteSize);
    const meta = await sharp(bytes).metadata();
    expect(meta).toMatchObject({ format: 'jpeg', width: 200, height: 400 });
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(bytes.toString('latin1')).not.toContain('SecretCam');

    const thumb = await req(tech, 'GET', `/attachments/${photo!.id}/file?size=thumb`);
    expect(thumb.statusCode).toBe(200);
    const thumbMeta = await sharp(thumb.rawPayload).metadata();
    expect(Math.max(thumbMeta.width!, thumbMeta.height!)).toBeLessThanOrEqual(480);
    expect(thumbMeta.exif).toBeUndefined();
  });

  it('accepts several photos, resizes large ones and links them to a finding', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id], {
      status: 'in_progress',
    });
    const unit = await seedEquipment(t.db, customer.propertyId);
    const [finding] = await t.db
      .insert(findings)
      .values({ jobId: job.id, equipmentId: unit.id })
      .returning();
    const big = await sharp({
      create: { width: 4000, height: 3000, channels: 3, background: '#888888' },
    })
      .jpeg()
      .toBuffer();
    const res = await upload(tech, job.id, [
      photoPart(big, 'big.jpg'),
      photoPart(await pngImage(), 'transparent.png', 'image/png'),
      { name: 'findingId', value: finding!.id },
    ]);
    expect(res.statusCode).toBe(201);
    const items = res.json<{ items: AttachmentDto[] }>().items;
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      width: 2560,
      height: 1920,
      findingId: finding!.id,
      equipmentId: unit.id,
    });
    expect(items[1]).toMatchObject({ contentType: 'image/jpeg', width: 300, height: 300 });

    // Deleting the finding keeps its photos on the job.
    await req(tech, 'DELETE', `/jobs/${job.id}/findings/${finding!.id}`);
    const rows = await t.db.select().from(attachments).where(eq(attachments.jobId, job.id));
    expect(rows.every((r) => r.ownerType === 'job' && r.ownerId === job.id)).toBe(true);
  });

  it('rejects files that are not photos', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const fake = await upload(tech, job.id, [
      photoPart(Buffer.from('not really a jpeg'), 'x.jpg', 'image/jpeg'),
    ]);
    expect(fake.statusCode).toBe(400);
    const pdf = await upload(tech, job.id, [
      photoPart(Buffer.from('%PDF-1.4'), 'x.pdf', 'application/pdf'),
    ]);
    expect(pdf.statusCode).toBe(400);
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
    );
    expect(
      (await upload(tech, job.id, [photoPart(svg, 'x.svg', 'image/svg+xml')])).statusCode,
    ).toBe(400);
    // An SVG sent as a generic image type is caught by the content check.
    expect((await upload(tech, job.id, [photoPart(svg, 'x.png', 'image/png')])).statusCode).toBe(
      400,
    );
    expect((await upload(tech, job.id, [{ name: 'caption', value: 'no file' }])).statusCode).toBe(
      400,
    );
    const notMultipart = await req(tech, 'POST', `/jobs/${job.id}/photos`, { photo: 'x' });
    expect(notMultipart.statusCode).toBe(400);
    expect(await t.db.select().from(attachments)).toHaveLength(0);
  });

  it('enforces the size and count limits', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const tooBig = await upload(tech, job.id, [photoPart(Buffer.alloc(15 * 1024 * 1024 + 10, 1))]);
    expect(tooBig.statusCode).toBe(413);
    const small = await sharp({
      create: { width: 10, height: 10, channels: 3, background: '#000' },
    })
      .jpeg()
      .toBuffer();
    const tooMany = await upload(
      tech,
      job.id,
      Array.from({ length: 11 }, (_, i) => photoPart(small, `p${i}.jpg`)),
    );
    expect(tooMany.statusCode).toBe(413);
    expect(await t.db.select().from(attachments)).toHaveLength(0);
  });

  it('checks equipment and finding belong to the job', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const other = await t.customer();
    const elsewhere = await seedEquipment(t.db, other.propertyId);
    const otherJob = await seedJob(t.db, other);
    const [foreignFinding] = await t.db.insert(findings).values({ jobId: otherJob.id }).returning();
    const image = await jpegWithExif();
    expect(
      (await upload(tech, job.id, [photoPart(image), { name: 'equipmentId', value: elsewhere.id }]))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await upload(tech, job.id, [
          photoPart(image),
          { name: 'findingId', value: foreignFinding!.id },
        ])
      ).statusCode,
    ).toBe(400);
    expect(
      (await upload(tech, job.id, [photoPart(image), { name: 'equipmentId', value: 'nope' }]))
        .statusCode,
    ).toBe(400);
    expect(await t.db.select().from(attachments)).toHaveLength(0);
  });

  it('is only for staff on the job while it is open', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const image = await jpegWithExif();
    expect((await upload(tech2, job.id, [photoPart(image)])).statusCode).toBe(404);
    expect((await upload(null, job.id, [photoPart(image)])).statusCode).toBe(401);
    const done = await seedJob(t.db, customer, { status: 'completed' }, [tech.id]);
    expect((await upload(tech, done.id, [photoPart(image)])).statusCode).toBe(409);
    expect((await upload(dispatcher, done.id, [photoPart(image)])).statusCode).toBe(201);
  });
});

describe('attachments', () => {
  async function uploadOne(actor: TestActor, jobId: string) {
    const res = await upload(actor, jobId, [photoPart(await jpegWithExif())]);
    return res.json<{ items: AttachmentDto[] }>().items[0]!;
  }

  it('serves files only to staff with access to the job (or its equipment)', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const photo = await uploadOne(tech, job.id);
    expect((await req(dispatcher, 'GET', `/attachments/${photo.id}/file`)).statusCode).toBe(200);
    expect((await req(tech2, 'GET', `/attachments/${photo.id}/file`)).statusCode).toBe(404);
    expect((await req(null, 'GET', `/attachments/${photo.id}/file`)).statusCode).toBe(401);
    expect((await req(tech, 'GET', `/attachments/${photo.id}/file?size=huge`)).statusCode).toBe(
      400,
    );
    expect(
      (await req(tech, 'GET', '/attachments/00000000-0000-4000-8000-000000000000/file')).statusCode,
    ).toBe(404);

    // An equipment photo saved by the office: visible to technicians working at that address.
    const unit = await seedEquipment(t.db, customer.propertyId);
    const [equipmentPhoto] = await t.db
      .insert(attachments)
      .values({
        ownerType: 'equipment',
        ownerId: unit.id,
        customerId: customer.id,
        equipmentId: unit.id,
        storageKey: `equipment/${unit.id}/plate.jpg`,
        contentType: 'image/jpeg',
        byteSize: 3,
        sha256: 'x',
      })
      .returning();
    await t.app.deps.storage.put(
      `equipment/${unit.id}/plate.jpg`,
      Buffer.from('abc'),
      'image/jpeg',
    );
    const asTech = await req(tech, 'GET', `/attachments/${equipmentPhoto!.id}/file`);
    expect(asTech.statusCode).toBe(200);
    expect(asTech.rawPayload.toString()).toBe('abc');
    // No thumbnail stored: the full file is served.
    expect(
      (
        await req(tech, 'GET', `/attachments/${equipmentPhoto!.id}/file?size=thumb`)
      ).rawPayload.toString(),
    ).toBe('abc');
    expect((await req(tech2, 'GET', `/attachments/${equipmentPhoto!.id}/file`)).statusCode).toBe(
      404,
    );
  });

  it('redirects to a short-lived signed URL when storage provides one', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const photo = await uploadOne(tech, job.id);
    const signed: Storage = {
      put: async () => undefined,
      get: async () => Buffer.from(''),
      remove: async () => undefined,
      signedUrl: async (key) => `https://files.example.com/${key}?sig=abc`,
    };
    const app = await buildApp({ config: t.config, db: t.db, storage: signed, logger: false });
    try {
      const res = await app.inject({
        method: 'GET',
        url: `${API}/attachments/${photo.id}/file?size=thumb`,
        headers: tech.headers,
      });
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toBe(
        `https://files.example.com/jobs/${job.id}/${photo.id}_thumb.jpg?sig=abc`,
      );
      expect(res.headers['cache-control']).toContain('private');
    } finally {
      await app.close();
    }
  });

  it('updates the caption and customer visibility', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id]);
    const photo = await uploadOne(tech, job.id);
    const res = await req(tech, 'PATCH', `/attachments/${photo.id}`, {
      caption: 'Rusted pan',
      visibleToCustomer: false,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<AttachmentDto>()).toMatchObject({
      caption: 'Rusted pan',
      visibleToCustomer: false,
    });
    expect((await req(tech, 'PATCH', `/attachments/${photo.id}`, {})).statusCode).toBe(400);
    expect(
      (await req(tech2, 'PATCH', `/attachments/${photo.id}`, { caption: 'x' })).statusCode,
    ).toBe(404);
    expect(
      (await req(null, 'PATCH', `/attachments/${photo.id}`, { caption: 'x' })).statusCode,
    ).toBe(401);
  });

  it('lets the uploader delete before completion and the office at any time', async () => {
    const job = await seedScheduledJob(t.db, customer, WED_8AM, [tech.id, tech2.id], {
      status: 'in_progress',
    });
    const mine = await uploadOne(tech, job.id);
    const theirs = await uploadOne(tech2, job.id);

    expect((await req(tech, 'DELETE', `/attachments/${theirs.id}`)).statusCode).toBe(409);
    expect((await req(tech, 'DELETE', `/attachments/${mine.id}`)).statusCode).toBe(204);
    const [row] = await t.db.select().from(attachments).where(eq(attachments.id, mine.id));
    expect(row).toBeUndefined();
    await expect(t.app.deps.storage.get(`jobs/${job.id}/${mine.id}.jpg`)).rejects.toThrow();
    await expect(t.app.deps.storage.get(`jobs/${job.id}/${mine.id}_thumb.jpg`)).rejects.toThrow();
    const [entry] = await t.db.select().from(auditLog).where(eq(auditLog.entityId, mine.id));
    expect(entry).toMatchObject({ action: 'attachment.deleted', actorId: tech.id });

    const another = await uploadOne(tech2, job.id);
    await t.db.update(jobs).set({ status: 'completed' }).where(eq(jobs.id, job.id));
    expect((await req(tech2, 'DELETE', `/attachments/${another.id}`)).statusCode).toBe(409);
    expect(
      (await req(tech2, 'PATCH', `/attachments/${another.id}`, { caption: 'x' })).statusCode,
    ).toBe(409);
    expect((await req(dispatcher, 'DELETE', `/attachments/${another.id}`)).statusCode).toBe(204);
    expect((await req(dispatcher, 'DELETE', `/attachments/${another.id}`)).statusCode).toBe(404);
    expect((await req(null, 'DELETE', `/attachments/${theirs.id}`)).statusCode).toBe(401);
  });

  it('does not let the jobs routes change files owned by other modules', async () => {
    const [signature] = await t.db
      .insert(attachments)
      .values({
        ownerType: 'signature',
        ownerId: customer.id,
        customerId: customer.id,
        storageKey: 'signatures/x.png',
        contentType: 'image/png',
        byteSize: 1,
        sha256: 'x',
      })
      .returning();
    expect((await req(dispatcher, 'DELETE', `/attachments/${signature!.id}`)).statusCode).toBe(404);
    expect(
      (await req(dispatcher, 'PATCH', `/attachments/${signature!.id}`, { caption: 'x' }))
        .statusCode,
    ).toBe(404);
  });
});
