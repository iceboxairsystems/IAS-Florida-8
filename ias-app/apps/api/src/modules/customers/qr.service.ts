/**
 * QR stickers on equipment.
 *
 * Every unit can carry a sticker whose QR code opens the client app at
 * /q/<token>. Who may do what:
 * - office (customers.write): create the code of any unit, replace it (rotate), look up any sticker;
 * - technicians: create codes and look up stickers only for units at an address where
 *   they have an assigned job (404 otherwise, as for jobs that aren't theirs);
 * - customers: a sticker resolves only to their own unit (404 otherwise, whether or
 *   not the code exists).
 */
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { can, normalizeQrToken, type PortalQrLookupDto, type QrLookupDto, type StaffRole } from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import { equipment, jobAssignments, jobs, properties } from '../../db/schema';
import { audit } from '../../lib/audit';
import { forbidden, notFound } from '../../lib/errors';
import { equipmentQrStaffUrl, generateQrToken } from '../../lib/qr';
import type { EquipmentRow } from './dto';

/** The signed-in staff member asking. */
export interface QrActor {
  id: string;
  role: StaffRole;
}

export type EquipmentWithQr = EquipmentRow & { qrToken: string };

/** True when the staff member may see units at this address (office: any; technicians: assigned there). */
export async function staffCanReachProperty(db: DbOrTx, actor: QrActor, propertyId: string): Promise<boolean> {
  if (can(actor.role, 'customers.write')) return true;
  if (!can(actor.role, 'jobs.work')) return false;
  const [row] = await db
    .select({ jobId: jobs.id })
    .from(jobs)
    .innerJoin(jobAssignments, eq(jobAssignments.jobId, jobs.id))
    .where(and(eq(jobs.propertyId, propertyId), eq(jobAssignments.staffUserId, actor.id)))
    .limit(1);
  return Boolean(row);
}

/** Locks the equipment row (for update) if the actor may reach it, else 404. */
async function lockEquipmentFor(tx: DbOrTx, actor: QrActor, equipmentId: string): Promise<EquipmentRow> {
  const [row] = await tx.select().from(equipment).where(eq(equipment.id, equipmentId)).for('update');
  if (!row || !(await staffCanReachProperty(tx, actor, row.propertyId))) throw notFound('Equipment');
  return row;
}

/**
 * Stores a fresh random token on the unit. A collision with another unit's
 * token (about 1 in 10^17 per pair) is retried inside a savepoint.
 */
async function assignNewToken(tx: DbOrTx, equipmentId: string): Promise<EquipmentWithQr> {
  for (let attempt = 0; ; attempt++) {
    const token = generateQrToken();
    try {
      const [row] = await tx.transaction((sp) =>
        sp.update(equipment).set({ qrToken: token }).where(eq(equipment.id, equipmentId)).returning(),
      );
      if (!row) throw notFound('Equipment');
      return row as EquipmentWithQr;
    } catch (error) {
      const pg = error as { code?: unknown; cause?: { code?: unknown } } | null;
      const unique = pg?.code === '23505' || pg?.cause?.code === '23505';
      if (!unique || attempt >= 4) throw error;
    }
  }
}

/**
 * The unit's sticker code, created if missing. `rotate` replaces it (the old
 * sticker stops working) and is for the office only. Idempotent: two people
 * printing the same unit at once get the same code (row lock).
 */
export async function ensureEquipmentQr(
  tx: DbOrTx,
  request: FastifyRequest | null,
  actor: QrActor,
  equipmentId: string,
  options: { rotate?: boolean } = {},
): Promise<{ row: EquipmentWithQr; created: boolean; rotated: boolean }> {
  const current = await lockEquipmentFor(tx, actor, equipmentId);
  const rotate = Boolean(options.rotate);
  if (rotate && !can(actor.role, 'customers.write')) {
    throw forbidden('Only the office can replace a QR code');
  }
  if (current.qrToken && !rotate) return { row: current as EquipmentWithQr, created: false, rotated: false };

  const row = await assignNewToken(tx, equipmentId);
  const rotated = Boolean(current.qrToken);
  await audit(tx, request, {
    action: rotated ? 'equipment.qr_rotated' : 'equipment.qr_created',
    entityType: 'equipment',
    entityId: equipmentId,
    metadata: { propertyId: current.propertyId },
  });
  return { row, created: !rotated, rotated };
}

/** Codes for every active unit at an address (creating the missing ones), for a sheet of stickers. */
export async function ensurePropertyQrs(
  tx: DbOrTx,
  request: FastifyRequest | null,
  actor: QrActor,
  propertyId: string,
): Promise<EquipmentWithQr[]> {
  const [property] = await tx.select({ id: properties.id }).from(properties).where(eq(properties.id, propertyId)).limit(1);
  if (!property || !(await staffCanReachProperty(tx, actor, propertyId))) throw notFound('Address');
  const units = await tx
    .select({ id: equipment.id })
    .from(equipment)
    .where(and(eq(equipment.propertyId, propertyId), eq(equipment.status, 'active')))
    .orderBy(asc(equipment.createdAt), asc(equipment.id));
  const out: EquipmentWithQr[] = [];
  for (const unit of units) {
    out.push((await ensureEquipmentQr(tx, request, actor, unit.id)).row);
  }
  return out;
}

/** Staff: which unit a sticker belongs to (same reach as above; 404 otherwise). */
export async function lookupQrForStaff(db: DbOrTx, actor: QrActor, rawToken: string): Promise<QrLookupDto> {
  const token = normalizeQrToken(rawToken);
  if (!token) throw notFound('Equipment');
  const [row] = await db
    .select({ equipmentId: equipment.id, propertyId: equipment.propertyId, customerId: properties.customerId })
    .from(equipment)
    .innerJoin(properties, eq(properties.id, equipment.propertyId))
    .where(eq(equipment.qrToken, token))
    .limit(1);
  if (!row || !(await staffCanReachProperty(db, actor, row.propertyId))) throw notFound('Equipment');
  return row;
}

/**
 * Customer: the unit behind a sticker, only when it is at one of their
 * addresses. Unknown codes and other customers' units are the same 404, from
 * the same single query, so the answer never tells whether a code exists.
 */
export async function lookupQrForPortal(db: DbOrTx, customerId: string, rawToken: string): Promise<PortalQrLookupDto> {
  const token = normalizeQrToken(rawToken);
  if (!token) throw notFound('Equipment');
  const [row] = await db
    .select({ equipmentId: equipment.id })
    .from(equipment)
    .innerJoin(properties, eq(properties.id, equipment.propertyId))
    .where(and(eq(equipment.qrToken, token), eq(properties.customerId, customerId)))
    .limit(1);
  if (!row) throw notFound('Equipment');
  return { equipmentId: row.equipmentId, staffUrl: equipmentQrStaffUrl(token) };
}

