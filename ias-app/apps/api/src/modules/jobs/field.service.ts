/**
 * On-site work on a job: equipment at the job's address, findings
 * (inspection checklist results) and photos.
 *
 * Who may change what:
 * - the office (owner, dispatcher) on any job that isn't canceled;
 * - an assigned technician while the job is open (not completed or canceled).
 * Technicians who aren't assigned get a 404, as for the job itself.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  worstFindingResult,
  type CreateFindingInput,
  type EquipmentCreateInput,
  type EquipmentUpdateInput,
  type PhotoUploadFields,
  type UpdateAttachmentInput,
  type UpdateFindingInput,
} from '@ias/shared';
import type { Database, DbOrTx } from '../../db/client';
import { attachments, equipment, findings, jobAssignments, jobs } from '../../db/schema';
import { audit } from '../../lib/audit';
import { badRequest, conflict, notFound } from '../../lib/errors';
import type { ProcessedImage } from '../../lib/images';
import type { Storage } from '../../lib/storage';
import type { AttachmentRow, EquipmentRow, FindingRow, JobRow } from './dto';
import { getJobForActor, isAssigned, isOffice, type Actor } from './service';

/** Throws unless the actor may still change field work on this job. */
export function assertFieldWritable(job: JobRow, actor: Actor): void {
  if (job.status === 'canceled') throw conflict('This job was canceled');
  if (job.status === 'completed' && !isOffice(actor)) {
    throw conflict('This job is completed. Ask the office to make changes');
  }
}

async function equipmentAtProperty(
  db: DbOrTx,
  equipmentId: string,
  propertyId: string,
): Promise<EquipmentRow | null> {
  const [row] = await db.select().from(equipment).where(eq(equipment.id, equipmentId));
  return row && row.propertyId === propertyId ? row : null;
}

async function assertEquipmentAtJob(db: DbOrTx, equipmentId: string, job: JobRow): Promise<void> {
  if (!(await equipmentAtProperty(db, equipmentId, job.propertyId))) {
    throw badRequest('This equipment is not at the job’s address', {
      equipmentId: ['This equipment is not at the job’s address'],
    });
  }
}

// ---------------------------------------------------------------------------
// Equipment
// ---------------------------------------------------------------------------

export type JobEquipmentChange =
  | { equipmentId?: undefined; values: EquipmentCreateInput }
  | { equipmentId: string; values: EquipmentUpdateInput };

/** Adds equipment at the job's address, or updates one that is already there. */
export async function saveJobEquipment(
  db: Database,
  actor: Actor,
  jobId: string,
  change: JobEquipmentChange,
): Promise<{ row: EquipmentRow; created: boolean }> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor);
    assertFieldWritable(job, actor);
    if (change.equipmentId === undefined) {
      const [row] = await tx
        .insert(equipment)
        .values({ ...change.values, type: change.values.type, propertyId: job.propertyId })
        .returning();
      if (!row) throw new Error('Equipment insert returned nothing');
      return { row, created: true };
    }
    const existing = await equipmentAtProperty(tx, change.equipmentId, job.propertyId);
    if (!existing) throw notFound('Equipment');
    const installDate =
      change.values.installDate !== undefined ? change.values.installDate : existing.installDate;
    const warrantyExpires =
      change.values.warrantyExpires !== undefined
        ? change.values.warrantyExpires
        : existing.warrantyExpires;
    if (installDate && warrantyExpires && warrantyExpires < installDate) {
      throw badRequest('Warranty cannot end before the install date', {
        warrantyExpires: ['Warranty cannot end before the install date'],
      });
    }
    const [row] = await tx
      .update(equipment)
      .set(change.values)
      .where(eq(equipment.id, existing.id))
      .returning();
    if (!row) throw notFound('Equipment');
    return { row, created: false };
  });
}

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

export async function listFindings(db: DbOrTx, actor: Actor, jobId: string): Promise<FindingRow[]> {
  const job = await getJobForActor(db, jobId, actor);
  return db
    .select()
    .from(findings)
    .where(eq(findings.jobId, job.id))
    .orderBy(asc(findings.createdAt));
}

export async function createFinding(
  db: Database,
  actor: Actor,
  jobId: string,
  input: CreateFindingInput,
): Promise<FindingRow> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor);
    assertFieldWritable(job, actor);
    if (input.equipmentId) await assertEquipmentAtJob(tx, input.equipmentId, job);
    const [row] = await tx
      .insert(findings)
      .values({
        jobId: job.id,
        equipmentId: input.equipmentId ?? null,
        overall: input.overall ?? worstFindingResult(input.checklist.map((c) => c.result)),
        checklist: input.checklist,
        readings: input.readings,
        notes: input.notes ?? null,
        visibleToCustomer: input.visibleToCustomer ?? true,
        createdById: actor.id,
      })
      .returning();
    if (!row) throw new Error('Finding insert returned nothing');
    return row;
  });
}

async function findingOfJob(db: DbOrTx, job: JobRow, findingId: string): Promise<FindingRow> {
  const [row] = await db
    .select()
    .from(findings)
    .where(and(eq(findings.id, findingId), eq(findings.jobId, job.id)));
  if (!row) throw notFound('Finding');
  return row;
}

export async function updateFinding(
  db: Database,
  actor: Actor,
  jobId: string,
  findingId: string,
  input: UpdateFindingInput,
): Promise<FindingRow> {
  return db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor);
    const existing = await findingOfJob(tx, job, findingId);
    assertFieldWritable(job, actor);
    if (input.equipmentId) await assertEquipmentAtJob(tx, input.equipmentId, job);
    const changes: Partial<typeof findings.$inferInsert> = {};
    if (input.equipmentId !== undefined) changes.equipmentId = input.equipmentId;
    if (input.checklist !== undefined) changes.checklist = input.checklist;
    if (input.readings !== undefined) changes.readings = input.readings;
    if (input.notes !== undefined) changes.notes = input.notes;
    if (input.visibleToCustomer !== undefined) changes.visibleToCustomer = input.visibleToCustomer;
    if (input.overall !== undefined) changes.overall = input.overall;
    else if (input.checklist !== undefined)
      changes.overall = worstFindingResult(input.checklist.map((c) => c.result));
    const [row] = await tx
      .update(findings)
      .set(changes)
      .where(eq(findings.id, existing.id))
      .returning();
    if (!row) throw notFound('Finding');
    return row;
  });
}

export async function deleteFinding(
  db: Database,
  actor: Actor,
  jobId: string,
  findingId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const job = await getJobForActor(tx, jobId, actor);
    const existing = await findingOfJob(tx, job, findingId);
    assertFieldWritable(job, actor);
    // Keep the finding's photos on the job.
    await tx
      .update(attachments)
      .set({ ownerType: 'job', ownerId: job.id })
      .where(and(eq(attachments.ownerType, 'finding'), eq(attachments.ownerId, existing.id)));
    await tx.delete(findings).where(eq(findings.id, existing.id));
  });
}

// ---------------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------------

/**
 * Stores processed photos for a job (`jobs/<jobId>/<id>.jpg` + `_thumb.jpg`)
 * and records them. Files already written are removed if anything fails.
 */
export async function addJobPhotos(
  deps: { db: Database; storage: Storage },
  actor: Actor,
  job: JobRow,
  images: ProcessedImage[],
  fields: PhotoUploadFields,
): Promise<AttachmentRow[]> {
  const { db, storage } = deps;
  assertFieldWritable(job, actor);

  let equipmentId = fields.equipmentId ?? null;
  const findingId = fields.findingId ?? null;
  if (findingId) {
    const [finding] = await db
      .select({ jobId: findings.jobId, equipmentId: findings.equipmentId })
      .from(findings)
      .where(eq(findings.id, findingId));
    if (!finding || finding.jobId !== job.id) {
      throw badRequest('This finding is not on this job', {
        findingId: ['This finding is not on this job'],
      });
    }
    equipmentId ??= finding.equipmentId;
  }
  if (equipmentId) await assertEquipmentAtJob(db, equipmentId, job);

  const written: string[] = [];
  try {
    const rows: (typeof attachments.$inferInsert)[] = [];
    for (const image of images) {
      const id = randomUUID();
      const storageKey = `jobs/${job.id}/${id}.jpg`;
      const thumbStorageKey = `jobs/${job.id}/${id}_thumb.jpg`;
      await storage.put(storageKey, image.full.data, image.full.contentType);
      written.push(storageKey);
      await storage.put(thumbStorageKey, image.thumb.data, image.thumb.contentType);
      written.push(thumbStorageKey);
      rows.push({
        id,
        ownerType: findingId ? 'finding' : 'job',
        ownerId: findingId ?? job.id,
        customerId: job.customerId,
        jobId: job.id,
        equipmentId,
        storageKey,
        thumbStorageKey,
        contentType: image.full.contentType,
        byteSize: image.full.byteSize,
        sha256: image.full.sha256,
        width: image.full.width,
        height: image.full.height,
        caption: fields.caption ?? null,
        visibleToCustomer: fields.visibleToCustomer ?? true,
        uploadedByStaffId: actor.id,
      });
    }
    return await db.insert(attachments).values(rows).returning();
  } catch (error) {
    await Promise.all(written.map((key) => storage.remove(key).catch(() => undefined)));
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Attachments (files)
// ---------------------------------------------------------------------------

/** True when the technician has (or had) a job at the property where this equipment is. */
async function worksAtEquipment(
  db: DbOrTx,
  equipmentId: string,
  staffUserId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ one: jobs.id })
    .from(jobAssignments)
    .innerJoin(jobs, eq(jobs.id, jobAssignments.jobId))
    .innerJoin(equipment, eq(equipment.propertyId, jobs.propertyId))
    .where(and(eq(jobAssignments.staffUserId, staffUserId), eq(equipment.id, equipmentId)))
    .limit(1);
  return Boolean(row);
}

/**
 * An attachment the staff member may open: the office sees all; a technician
 * sees files of jobs assigned to them and of equipment at those addresses.
 */
export async function getAttachmentForActor(
  db: DbOrTx,
  actor: Actor,
  attachmentId: string,
): Promise<AttachmentRow> {
  const [row] = await db.select().from(attachments).where(eq(attachments.id, attachmentId));
  if (!row) throw notFound('File');
  if (isOffice(actor)) return row;
  if (row.jobId && (await isAssigned(db, row.jobId, actor.id))) return row;
  if (row.equipmentId && (await worksAtEquipment(db, row.equipmentId, actor.id))) return row;
  throw notFound('File');
}

/** Job photos (owned by a job or one of its findings) that the actor may change. */
async function getJobPhotoForChange(
  db: DbOrTx,
  actor: Actor,
  attachmentId: string,
): Promise<{ photo: AttachmentRow; job: JobRow }> {
  const photo = await getAttachmentForActor(db, actor, attachmentId);
  if ((photo.ownerType !== 'job' && photo.ownerType !== 'finding') || !photo.jobId)
    throw notFound('Photo');
  const job = await getJobForActor(db, photo.jobId, actor);
  return { photo, job };
}

export async function updateAttachment(
  db: Database,
  actor: Actor,
  attachmentId: string,
  input: UpdateAttachmentInput,
): Promise<AttachmentRow> {
  const { photo, job } = await getJobPhotoForChange(db, actor, attachmentId);
  if (!isOffice(actor)) assertFieldWritable(job, actor);
  const changes: Partial<typeof attachments.$inferInsert> = {};
  if (input.caption !== undefined) changes.caption = input.caption;
  if (input.visibleToCustomer !== undefined) changes.visibleToCustomer = input.visibleToCustomer;
  const [row] = await db
    .update(attachments)
    .set(changes)
    .where(eq(attachments.id, photo.id))
    .returning();
  if (!row) throw notFound('Photo');
  return row;
}

/**
 * Deletes a job photo: the office at any time, or the technician who uploaded
 * it while the job is still open. The stored files are removed afterwards.
 */
export async function deleteAttachment(
  deps: { db: Database; storage: Storage; log: { warn: (obj: object, msg: string) => void } },
  request: FastifyRequest,
  actor: Actor,
  attachmentId: string,
): Promise<void> {
  const { db, storage } = deps;
  const { photo, job } = await getJobPhotoForChange(db, actor, attachmentId);
  if (!isOffice(actor)) {
    if (photo.uploadedByStaffId !== actor.id)
      throw conflict('Only the office or the person who took this photo can delete it');
    assertFieldWritable(job, actor);
  }
  await db.transaction(async (tx) => {
    await tx.delete(attachments).where(eq(attachments.id, photo.id));
    await audit(tx, request, {
      action: 'attachment.deleted',
      entityType: 'attachment',
      entityId: photo.id,
      metadata: { jobId: photo.jobId, ownerType: photo.ownerType },
    });
  });
  for (const key of [photo.storageKey, photo.thumbStorageKey]) {
    if (!key) continue;
    await storage
      .remove(key)
      .catch((err: unknown) => deps.log.warn({ err, key }, 'could not remove stored file'));
  }
}

/**
 * Sends an attachment's bytes: a redirect to a short-lived signed URL when the
 * storage provides one (S3/R2), else the bytes streamed by the API.
 */
export async function sendAttachmentFile(
  reply: FastifyReply,
  storage: Storage,
  row: AttachmentRow,
  size: 'thumb' | 'full',
): Promise<FastifyReply> {
  const thumb = size === 'thumb' && row.thumbStorageKey;
  const key = thumb ? row.thumbStorageKey! : row.storageKey;
  const contentType = thumb ? 'image/jpeg' : row.contentType;
  const signed = await storage.signedUrl(key, 300);
  if (signed) {
    return reply.header('cache-control', 'private, no-store').redirect(signed, 302);
  }
  let body: Buffer;
  try {
    body = await storage.get(key);
  } catch {
    throw notFound('File');
  }
  return reply
    .header('content-type', contentType)
    .header('content-length', body.length)
    .header('cache-control', 'private, max-age=3600')
    .header('content-disposition', 'inline')
    .send(body);
}
