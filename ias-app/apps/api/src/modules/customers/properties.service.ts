/**
 * Properties (service addresses) and their equipment, with equipment history.
 *
 * Cross-module API (other modules may import these):
 * - getPropertyRow(db, id) / getEquipmentRow(db, id)      row or 404
 * - createEquipment(tx, request, propertyId, input)       e.g. a technician adding a unit during a visit
 *   (the jobs module checks the assignment first)
 * - updateEquipment(tx, request, id, input)
 */
import { and, asc, desc, eq, exists, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type {
  equipmentCreateSchema,
  EquipmentHistoryDto,
  FindingResult,
  equipmentUpdateSchema,
  EquipmentVisitDto,
  PortalEquipmentDetailDto,
  PortalEquipmentVisitDto,
  PortalPropertyDto,
  portalPropertyCreateSchema,
  propertyCreateSchema,
  PropertyDto,
  propertyUpdateSchema,
} from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import {
  attachments,
  customers,
  equipment,
  estimates,
  findings,
  invoices,
  jobs,
  memberships,
  properties,
  serviceRequests,
} from '../../db/schema';
import { audit } from '../../lib/audit';
import { qrUrlOrNull } from '../../lib/qr';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { guessCountyFromZip } from './address';
import {
  iso,
  toAddressSummaryDto,
  toEquipmentAttachmentDto,
  toEquipmentDto,
  toFindingDto,
  toPortalAddressDto,
  toPortalAttachmentDto,
  toPortalEquipmentDto,
  toPortalFindingDto,
  toPortalModel3dDto,
  toPortalPropertyDto,
  toPropertyDto,
  type AttachmentRow,
  type EquipmentRow,
  type PropertyRow,
} from './dto';
import { runAll } from './run-all';

export type PropertyCreateData = z.output<typeof propertyCreateSchema>;
export type PropertyUpdateData = z.output<typeof propertyUpdateSchema>;
export type EquipmentCreateData = z.output<typeof equipmentCreateSchema>;
export type EquipmentUpdateData = z.output<typeof equipmentUpdateSchema>;

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

export async function getPropertyRow(db: DbOrTx, id: string): Promise<PropertyRow> {
  const [row] = await db.select().from(properties).where(eq(properties.id, id)).limit(1);
  if (!row) throw notFound('Address');
  return row;
}

async function equipmentByProperty(
  db: DbOrTx,
  propertyIds: string[],
): Promise<Map<string, EquipmentRow[]>> {
  const map = new Map<string, EquipmentRow[]>();
  if (propertyIds.length === 0) return map;
  const rows = await db
    .select()
    .from(equipment)
    .where(inArray(equipment.propertyId, propertyIds))
    .orderBy(asc(equipment.status), asc(equipment.createdAt));
  for (const e of rows) {
    const list = map.get(e.propertyId) ?? [];
    list.push(e);
    map.set(e.propertyId, list);
  }
  return map;
}

type OptionalPropertyField = 'accessNotes' | 'isBilling' | 'latitude' | 'longitude' | 'buildingShape' | 'floors';

/** Inserts a property; keeps a single billing address per customer. */
export async function insertProperty(
  tx: DbOrTx,
  customerId: string,
  input: Omit<PropertyCreateData, OptionalPropertyField> & Partial<Pick<PropertyCreateData, OptionalPropertyField>>,
): Promise<PropertyRow> {
  const isBilling = input.isBilling ?? false;
  if (isBilling) {
    await tx
      .update(properties)
      .set({ isBilling: false })
      .where(eq(properties.customerId, customerId));
  }
  const [row] = await tx
    .insert(properties)
    .values({
      customerId,
      label: input.label ?? null,
      line1: input.line1,
      line2: input.line2 ?? null,
      city: input.city,
      state: input.state,
      zip: input.zip,
      county: input.county ?? guessCountyFromZip(input.zip),
      accessNotes: input.accessNotes ?? null,
      isBilling,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      buildingShape: input.buildingShape ?? null,
      floors: input.floors ?? 1,
    })
    .returning();
  return row!;
}

export async function listProperties(db: DbOrTx, customerId: string): Promise<PropertyDto[]> {
  const [c] = await db
    .select({ id: customers.id })
    .from(customers)
    .where(eq(customers.id, customerId))
    .limit(1);
  if (!c) throw notFound('Customer');
  const rows = await db
    .select()
    .from(properties)
    .where(eq(properties.customerId, customerId))
    .orderBy(
      sql`${properties.archivedAt} is not null`,
      desc(properties.isBilling),
      asc(properties.createdAt),
    );
  const eqBy = await equipmentByProperty(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((p) => toPropertyDto(p, eqBy.get(p.id) ?? []));
}

export async function getPropertyDto(db: DbOrTx, id: string): Promise<PropertyDto> {
  const row = await getPropertyRow(db, id);
  const eqBy = await equipmentByProperty(db, [row.id]);
  return toPropertyDto(row, eqBy.get(row.id) ?? []);
}

export async function createProperty(
  tx: DbOrTx,
  request: FastifyRequest | null,
  customerId: string,
  input: PropertyCreateData,
): Promise<PropertyRow> {
  const [c] = await tx
    .select({ id: customers.id })
    .from(customers)
    .where(eq(customers.id, customerId))
    .limit(1);
  if (!c) throw notFound('Customer');
  const row = await insertProperty(tx, customerId, input);
  await audit(tx, request, {
    action: 'property.created',
    entityType: 'property',
    entityId: row.id,
    metadata: { customerId },
  });
  return row;
}

export async function updateProperty(
  tx: DbOrTx,
  request: FastifyRequest | null,
  id: string,
  input: PropertyUpdateData,
): Promise<PropertyRow> {
  const current = await getPropertyRow(tx, id);
  if (input.isBilling) {
    await tx
      .update(properties)
      .set({ isBilling: false })
      .where(and(eq(properties.customerId, current.customerId), ne(properties.id, id)));
  }
  const zipChanged = input.zip !== undefined && input.zip !== current.zip;
  const [row] = await tx
    .update(properties)
    .set({
      ...(input.label !== undefined ? { label: input.label } : {}),
      ...(input.line1 !== undefined ? { line1: input.line1 } : {}),
      ...(input.line2 !== undefined ? { line2: input.line2 } : {}),
      ...(input.city !== undefined ? { city: input.city } : {}),
      ...(input.state !== undefined ? { state: input.state } : {}),
      ...(input.zip !== undefined ? { zip: input.zip } : {}),
      // A new ZIP re-guesses the county unless the office set it in the same request.
      ...(input.county !== undefined
        ? { county: input.county }
        : zipChanged && input.zip
          ? { county: guessCountyFromZip(input.zip) }
          : {}),
      ...(input.accessNotes !== undefined ? { accessNotes: input.accessNotes } : {}),
      ...(input.isBilling !== undefined ? { isBilling: input.isBilling } : {}),
      ...(input.latitude !== undefined ? { latitude: input.latitude } : {}),
      ...(input.longitude !== undefined ? { longitude: input.longitude } : {}),
      ...(input.buildingShape !== undefined ? { buildingShape: input.buildingShape } : {}),
      ...(input.floors !== undefined ? { floors: input.floors } : {}),
    })
    .where(eq(properties.id, id))
    .returning();
  await audit(tx, request, {
    action: 'property.updated',
    entityType: 'property',
    entityId: id,
    metadata: { customerId: current.customerId, fields: Object.keys(input) },
  });
  return row!;
}

/** True when the property has service history that must be kept. */
async function propertyHasHistory(tx: DbOrTx, id: string): Promise<boolean> {
  const one = sql`1`;
  const [row] = await tx
    .select({
      any: sql<boolean>`${exists(tx.select({ one }).from(jobs).where(eq(jobs.propertyId, id)))}
        or ${exists(tx.select({ one }).from(estimates).where(eq(estimates.propertyId, id)))}
        or ${exists(tx.select({ one }).from(invoices).where(eq(invoices.propertyId, id)))}
        or ${exists(tx.select({ one }).from(memberships).where(eq(memberships.propertyId, id)))}
        or ${exists(tx.select({ one }).from(serviceRequests).where(eq(serviceRequests.propertyId, id)))}
        or ${exists(
          tx
            .select({ one })
            .from(attachments)
            .innerJoin(equipment, eq(attachments.equipmentId, equipment.id))
            .where(eq(equipment.propertyId, id)),
        )}`,
    })
    .from(properties)
    .where(eq(properties.id, id));
  return Boolean(row?.any);
}

/** Deletes an address, or archives it when it has jobs or other history. */
export async function removeProperty(
  tx: DbOrTx,
  request: FastifyRequest | null,
  id: string,
): Promise<'deleted' | 'archived'> {
  const current = await getPropertyRow(tx, id);
  if (await propertyHasHistory(tx, id)) {
    if (!current.archivedAt) {
      await tx
        .update(properties)
        .set({ archivedAt: new Date(), isBilling: false })
        .where(eq(properties.id, id));
    }
    await audit(tx, request, {
      action: 'property.archived',
      entityType: 'property',
      entityId: id,
      metadata: { customerId: current.customerId },
    });
    return 'archived';
  }
  await tx.delete(properties).where(eq(properties.id, id));
  await audit(tx, request, {
    action: 'property.deleted',
    entityType: 'property',
    entityId: id,
    metadata: { customerId: current.customerId, line1: current.line1, zip: current.zip },
  });
  return 'deleted';
}

export async function restoreProperty(
  tx: DbOrTx,
  request: FastifyRequest | null,
  id: string,
): Promise<void> {
  const current = await getPropertyRow(tx, id);
  if (!current.archivedAt) return;
  await tx.update(properties).set({ archivedAt: null }).where(eq(properties.id, id));
  await audit(tx, request, {
    action: 'property.restored',
    entityType: 'property',
    entityId: id,
    metadata: { customerId: current.customerId },
  });
}

// ---------------------------------------------------------------------------
// Equipment
// ---------------------------------------------------------------------------

export async function getEquipmentRow(db: DbOrTx, id: string): Promise<EquipmentRow> {
  const [row] = await db.select().from(equipment).where(eq(equipment.id, id)).limit(1);
  if (!row) throw notFound('Equipment');
  return row;
}

export async function listEquipment(db: DbOrTx, propertyId: string): Promise<EquipmentRow[]> {
  await getPropertyRow(db, propertyId);
  const map = await equipmentByProperty(db, [propertyId]);
  return map.get(propertyId) ?? [];
}

function assertWarrantyAfterInstall(
  installDate: string | null,
  warrantyExpires: string | null,
): void {
  if (installDate && warrantyExpires && warrantyExpires < installDate) {
    throw badRequest('Some fields are not valid', {
      warrantyExpires: ['Warranty cannot end before the install date'],
    });
  }
}

export async function createEquipment(
  tx: DbOrTx,
  request: FastifyRequest | null,
  propertyId: string,
  input: EquipmentCreateData,
): Promise<EquipmentRow> {
  const property = await getPropertyRow(tx, propertyId);
  if (property.archivedAt)
    throw conflict('This address is archived. Restore it before adding equipment.');
  assertWarrantyAfterInstall(input.installDate ?? null, input.warrantyExpires ?? null);
  const [row] = await tx
    .insert(equipment)
    .values({
      propertyId,
      type: input.type,
      status: input.status,
      name: input.name ?? null,
      brand: input.brand ?? null,
      model: input.model ?? null,
      serial: input.serial ?? null,
      tonnage: input.tonnage ?? null,
      seer: input.seer ?? null,
      refrigerant: input.refrigerant ?? null,
      filterSize: input.filterSize ?? null,
      installDate: input.installDate ?? null,
      warrantyExpires: input.warrantyExpires ?? null,
      location: input.location ?? null,
      spot: input.spot ?? null,
      floor: input.floor ?? null,
      notes: input.notes ?? null,
    })
    .returning();
  await audit(tx, request, {
    action: 'equipment.created',
    entityType: 'equipment',
    entityId: row!.id,
    metadata: { propertyId, customerId: property.customerId },
  });
  return row!;
}

export async function updateEquipment(
  tx: DbOrTx,
  request: FastifyRequest | null,
  id: string,
  input: EquipmentUpdateData,
): Promise<EquipmentRow> {
  const current = await getEquipmentRow(tx, id);
  assertWarrantyAfterInstall(
    input.installDate !== undefined ? input.installDate : current.installDate,
    input.warrantyExpires !== undefined ? input.warrantyExpires : current.warrantyExpires,
  );
  const changes: Partial<typeof equipment.$inferInsert> = {};
  for (const key of Object.keys(input) as (keyof EquipmentUpdateData)[]) {
    const value = input[key];
    if (value !== undefined) Object.assign(changes, { [key]: value });
  }
  const [row] = await tx.update(equipment).set(changes).where(eq(equipment.id, id)).returning();
  await audit(tx, request, {
    action: 'equipment.updated',
    entityType: 'equipment',
    entityId: id,
    metadata: { propertyId: current.propertyId, fields: Object.keys(changes) },
  });
  return row!;
}

/** Deletes equipment, or marks it retired when it has findings or photos. */
export async function removeEquipment(
  tx: DbOrTx,
  request: FastifyRequest | null,
  id: string,
): Promise<'deleted' | 'retired'> {
  const current = await getEquipmentRow(tx, id);
  const one = sql`1`;
  const [history] = await tx
    .select({
      any: sql<boolean>`${exists(tx.select({ one }).from(findings).where(eq(findings.equipmentId, id)))}
        or ${exists(
          tx
            .select({ one })
            .from(attachments)
            .where(
              or(
                eq(attachments.equipmentId, id),
                and(eq(attachments.ownerType, 'equipment'), eq(attachments.ownerId, id)),
              ),
            ),
        )}
        or ${exists(tx.select({ one }).from(serviceRequests).where(eq(serviceRequests.equipmentId, id)))}`,
    })
    .from(equipment)
    .where(eq(equipment.id, id));
  if (history?.any) {
    if (current.status !== 'retired')
      await tx.update(equipment).set({ status: 'retired' }).where(eq(equipment.id, id));
    await audit(tx, request, {
      action: 'equipment.retired',
      entityType: 'equipment',
      entityId: id,
      metadata: { propertyId: current.propertyId },
    });
    return 'retired';
  }
  await tx.delete(equipment).where(eq(equipment.id, id));
  await audit(tx, request, {
    action: 'equipment.deleted',
    entityType: 'equipment',
    entityId: id,
    metadata: { propertyId: current.propertyId, type: current.type, serial: current.serial },
  });
  return 'deleted';
}

/** Attachments of an equipment: its own photos, photos of its findings and job photos tagged with it. */
function equipmentAttachmentFilter(equipmentId: string, findingIds: string[]): SQL {
  return or(
    eq(attachments.equipmentId, equipmentId),
    and(eq(attachments.ownerType, 'equipment'), eq(attachments.ownerId, equipmentId)),
    ...(findingIds.length
      ? [and(eq(attachments.ownerType, 'finding'), inArray(attachments.ownerId, findingIds))]
      : []),
  )!;
}

const jobDateOrder = sql`coalesce(${jobs.completedAt}, ${jobs.scheduledStart}, ${jobs.createdAt}) desc`;

/** Staff view: every visit with findings for this equipment, plus estimates, invoices and photos. */
export async function getEquipmentHistory(db: DbOrTx, id: string): Promise<EquipmentHistoryDto> {
  const item = await getEquipmentRow(db, id);
  const [row] = await db
    .select({ property: properties, customerName: customers.displayName })
    .from(properties)
    .innerJoin(customers, eq(customers.id, properties.customerId))
    .where(eq(properties.id, item.propertyId))
    .limit(1);
  const property = row!.property;

  const findingRows = await db
    .select()
    .from(findings)
    .where(eq(findings.equipmentId, id))
    .orderBy(desc(findings.createdAt));
  const findingIds = findingRows.map((f) => f.id);
  const files = await db
    .select()
    .from(attachments)
    .where(equipmentAttachmentFilter(id, findingIds))
    .orderBy(desc(attachments.createdAt));

  const jobIds = [
    ...new Set([
      ...findingRows.map((f) => f.jobId),
      ...files.map((a) => a.jobId).filter((j): j is string => !!j),
    ]),
  ];
  const [jobRows, estimateRows, invoiceRows] = jobIds.length
    ? await runAll(
        db,
        () => db.select().from(jobs).where(inArray(jobs.id, jobIds)).orderBy(jobDateOrder),
        () =>
          db
            .select({
              id: estimates.id,
              jobId: estimates.jobId,
              number: estimates.number,
              title: estimates.title,
              status: estimates.status,
            })
            .from(estimates)
            .where(inArray(estimates.jobId, jobIds))
            .orderBy(asc(estimates.number)),
        () =>
          db
            .select({
              id: invoices.id,
              jobId: invoices.jobId,
              number: invoices.number,
              status: invoices.status,
              totalCents: invoices.totalCents,
              amountPaidCents: invoices.amountPaidCents,
            })
            .from(invoices)
            .where(inArray(invoices.jobId, jobIds))
            .orderBy(asc(invoices.number)),
      )
    : [[], [], []];

  const visits: EquipmentVisitDto[] = jobRows.map((j) => ({
    job: {
      id: j.id,
      number: j.number,
      type: j.type,
      status: j.status,
      summary: j.summary,
      scheduledStart: iso(j.scheduledStart),
      completedAt: iso(j.completedAt),
      workSummary: j.workSummary,
    },
    findings: findingRows.filter((f) => f.jobId === j.id).map(toFindingDto),
    estimates: estimateRows
      .filter((e) => e.jobId === j.id)
      .map((e) => ({ id: e.id, number: e.number, title: e.title, status: e.status })),
    invoices: invoiceRows
      .filter((inv) => inv.jobId === j.id)
      .map((inv) => ({
        id: inv.id,
        number: inv.number,
        status: inv.status,
        totalCents: inv.totalCents,
        balanceCents: inv.status === 'void' ? 0 : Math.max(0, inv.totalCents - inv.amountPaidCents),
      })),
  }));

  return {
    equipment: toEquipmentDto(item),
    property: {
      ...toAddressSummaryDto(property),
      customerId: property.customerId,
      customerName: row!.customerName,
    },
    visits,
    attachments: files.map(toEquipmentAttachmentDto),
  };
}

// ---------------------------------------------------------------------------
// Client app (always scoped to the signed-in customer)
// ---------------------------------------------------------------------------

/**
 * Result of the newest finding the customer can see, per unit (shared on a
 * completed visit of this customer), for the condition shown in the 3D model.
 */
async function latestVisibleResults(
  db: DbOrTx,
  customerId: string,
  equipmentIds: string[],
): Promise<Map<string, FindingResult>> {
  const map = new Map<string, FindingResult>();
  if (!equipmentIds.length) return map;
  const rows = await db
    .select({ equipmentId: findings.equipmentId, overall: findings.overall })
    .from(findings)
    .innerJoin(jobs, eq(jobs.id, findings.jobId))
    .where(
      and(
        inArray(findings.equipmentId, equipmentIds),
        eq(findings.visibleToCustomer, true),
        eq(jobs.customerId, customerId),
        eq(jobs.status, 'completed'),
      ),
    )
    .orderBy(desc(findings.createdAt), desc(findings.id));
  for (const r of rows) if (r.equipmentId && !map.has(r.equipmentId)) map.set(r.equipmentId, r.overall);
  return map;
}

export async function listPortalProperties(
  db: DbOrTx,
  customerId: string,
): Promise<PortalPropertyDto[]> {
  const [customer] = await db
    .select({ type: customers.type })
    .from(customers)
    .where(eq(customers.id, customerId))
    .limit(1);
  if (!customer) throw notFound('Customer');
  const rows = await db
    .select()
    .from(properties)
    .where(and(eq(properties.customerId, customerId), isNull(properties.archivedAt)))
    .orderBy(desc(properties.isBilling), asc(properties.createdAt));
  const eqBy = await equipmentByProperty(
    db,
    rows.map((r) => r.id),
  );
  const results = await latestVisibleResults(
    db,
    customerId,
    [...eqBy.values()].flat().map((e) => e.id),
  );
  return rows.map((p) => {
    const units = eqBy.get(p.id) ?? [];
    return toPortalPropertyDto(p, units, toPortalModel3dDto(p, customer.type, units, results));
  });
}

export async function createPortalProperty(
  tx: DbOrTx,
  request: FastifyRequest | null,
  customerId: string,
  input: z.output<typeof portalPropertyCreateSchema>,
): Promise<PortalPropertyDto> {
  const [customer] = await tx
    .select({ type: customers.type })
    .from(customers)
    .where(eq(customers.id, customerId))
    .limit(1);
  if (!customer) throw notFound('Customer');
  const row = await insertProperty(tx, customerId, input);
  await audit(tx, request, {
    action: 'property.created',
    entityType: 'property',
    entityId: row.id,
    metadata: { customerId, via: 'client_app' },
  });
  return toPortalPropertyDto(row, [], toPortalModel3dDto(row, customer.type, [], new Map()));
}

/** Equipment of the customer (any of its properties) or 404. */
export async function getPortalEquipmentRow(
  db: DbOrTx,
  customerId: string,
  equipmentId: string,
): Promise<{ item: EquipmentRow; property: PropertyRow }> {
  const [row] = await db
    .select({ item: equipment, property: properties })
    .from(equipment)
    .innerJoin(properties, eq(properties.id, equipment.propertyId))
    .where(and(eq(equipment.id, equipmentId), eq(properties.customerId, customerId)))
    .limit(1);
  if (!row) throw notFound('Equipment');
  return row;
}

/**
 * Customer view of one piece of equipment: completed visits with the
 * technician's work summary, the findings and photos marked visible to the
 * customer. Never internal notes, equipment notes or costs.
 */
export async function getPortalEquipmentDetail(
  db: DbOrTx,
  customerId: string,
  equipmentId: string,
): Promise<PortalEquipmentDetailDto> {
  const { item, property } = await getPortalEquipmentRow(db, customerId, equipmentId);

  const findingRows = await db
    .select({ finding: findings })
    .from(findings)
    .innerJoin(jobs, eq(jobs.id, findings.jobId))
    .where(
      and(
        eq(findings.equipmentId, equipmentId),
        eq(findings.visibleToCustomer, true),
        eq(jobs.customerId, customerId),
        eq(jobs.status, 'completed'),
      ),
    )
    .orderBy(desc(findings.createdAt));
  const visibleFindings = findingRows.map((r) => r.finding);

  const fileRows: AttachmentRow[] = await db
    .select({ file: attachments })
    .from(attachments)
    .leftJoin(jobs, eq(jobs.id, attachments.jobId))
    .where(
      and(
        equipmentAttachmentFilter(
          equipmentId,
          visibleFindings.map((f) => f.id),
        ),
        eq(attachments.visibleToCustomer, true),
        eq(attachments.customerId, customerId),
        // Photos taken during a visit appear once the visit is completed.
        or(
          isNull(attachments.jobId),
          and(eq(jobs.status, 'completed'), eq(jobs.customerId, customerId)),
        ),
      ),
    )
    .orderBy(desc(attachments.createdAt))
    .then((rows) => rows.map((r) => r.file));

  const jobIds = [
    ...new Set([
      ...visibleFindings.map((f) => f.jobId),
      ...fileRows.map((a) => a.jobId).filter((j): j is string => !!j),
    ]),
  ];
  const jobRows = jobIds.length
    ? await db
        .select()
        .from(jobs)
        .where(
          and(
            inArray(jobs.id, jobIds),
            eq(jobs.customerId, customerId),
            eq(jobs.status, 'completed'),
          ),
        )
        .orderBy(jobDateOrder)
    : [];

  const visits: PortalEquipmentVisitDto[] = jobRows.map((j) => ({
    jobId: j.id,
    number: j.number,
    type: j.type,
    completedAt: iso(j.completedAt),
    workSummary: j.workSummary,
    findings: visibleFindings.filter((f) => f.jobId === j.id).map(toPortalFindingDto),
    attachmentIds: fileRows.filter((a) => a.jobId === j.id).map((a) => a.id),
  }));

  return {
    equipment: toPortalEquipmentDto(item),
    property: toPortalAddressDto(property),
    visits,
    attachments: fileRows.map(toPortalAttachmentDto),
    qrToken: item.qrToken,
    qrUrl: qrUrlOrNull(item.qrToken),
  };
}

/** Properties of the customer that are still active (used for request validation). */
export async function getActivePortalProperty(
  db: DbOrTx,
  customerId: string,
  propertyId: string,
): Promise<PropertyRow> {
  const [row] = await db
    .select()
    .from(properties)
    .where(
      and(
        eq(properties.id, propertyId),
        eq(properties.customerId, customerId),
        isNull(properties.archivedAt),
      ),
    )
    .limit(1);
  if (!row) throw notFound('Address');
  return row;
}
