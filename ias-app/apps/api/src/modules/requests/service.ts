/**
 * Service requests: visits customers ask for from the client app. The office
 * reviews them (team routes) and either schedules a job from one (the
 * scheduling module calls markRequestScheduled) or declines it.
 *
 * Cross-module API:
 * - markRequestScheduled(db, requestId, jobId, staffId)
 */
import { and, desc, eq, gt, sql, type SQL } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import {
  encodePreferredTimes,
  PORTAL_REQUESTS_PER_DAY,
  type Page,
  type PageQuery,
  type PortalServiceRequestDto,
  type portalServiceRequestCreateSchema,
  type ServiceRequestDto,
  type serviceRequestListQuerySchema,
} from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import { customers, equipment, portalUsers, properties, serviceRequests } from '../../db/schema';
import { audit } from '../../lib/audit';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors';
import { decodeCursor, encodeCursor, epochMs, timeIdCursorSchema } from '../customers/cursor';
import { getActivePortalProperty } from '../customers/properties.service';
import { toPortalServiceRequestDto, toServiceRequestDto } from './dto';

const createdMs = epochMs(serviceRequests.createdAt);

function joinedSelect(db: DbOrTx) {
  return db
    .select({
      request: serviceRequests,
      customer: customers,
      property: properties,
      equipment,
      portalUser: portalUsers,
      createdMs,
    })
    .from(serviceRequests)
    .innerJoin(customers, eq(customers.id, serviceRequests.customerId))
    .leftJoin(properties, eq(properties.id, serviceRequests.propertyId))
    .leftJoin(equipment, eq(equipment.id, serviceRequests.equipmentId))
    .leftJoin(portalUsers, eq(portalUsers.id, serviceRequests.portalUserId));
}

/** Newest first; keyset cursor on (created ms, id). */
function newestFirst(cursor: string | undefined): SQL | undefined {
  const c = decodeCursor(timeIdCursorSchema, cursor);
  return c ? sql`(${createdMs}, ${serviceRequests.id}) < (${c[0]}, ${c[1]}::uuid)` : undefined;
}

// ---------------------------------------------------------------------------
// Office
// ---------------------------------------------------------------------------

export async function listRequests(
  db: DbOrTx,
  query: z.output<typeof serviceRequestListQuerySchema>,
): Promise<Page<ServiceRequestDto>> {
  const rows = await joinedSelect(db)
    .where(
      and(
        query.status ? eq(serviceRequests.status, query.status) : undefined,
        query.customerId ? eq(serviceRequests.customerId, query.customerId) : undefined,
        newestFirst(query.cursor),
      ),
    )
    .orderBy(desc(createdMs), desc(serviceRequests.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toServiceRequestDto),
    nextCursor:
      rows.length > query.limit && last ? encodeCursor([last.createdMs, last.request.id]) : null,
  };
}

export async function getRequest(db: DbOrTx, id: string): Promise<ServiceRequestDto> {
  const [row] = await joinedSelect(db).where(eq(serviceRequests.id, id)).limit(1);
  if (!row) throw notFound('Request');
  return toServiceRequestDto(row);
}

export async function declineRequest(
  tx: DbOrTx,
  request: FastifyRequest | null,
  id: string,
  reason: string,
  staffId: string,
): Promise<void> {
  const [current] = await tx
    .select()
    .from(serviceRequests)
    .where(eq(serviceRequests.id, id))
    .limit(1);
  if (!current) throw notFound('Request');
  const [updated] = await tx
    .update(serviceRequests)
    .set({ status: 'declined', declineReason: reason, handledById: staffId, handledAt: new Date() })
    .where(and(eq(serviceRequests.id, id), eq(serviceRequests.status, 'new')))
    .returning({ id: serviceRequests.id });
  if (!updated) throw conflict('This request was already handled');
  await audit(tx, request, {
    action: 'service_request.declined',
    entityType: 'service_request',
    entityId: id,
    metadata: { customerId: current.customerId, reason },
  });
}

/**
 * Called by the scheduling module when it creates a job from a request, in
 * the same transaction. Idempotent for the same job; 409 when the request was
 * declined, canceled or scheduled as another job.
 */
export async function markRequestScheduled(
  db: DbOrTx,
  requestId: string,
  jobId: string,
  staffId: string,
): Promise<void> {
  const [current] = await db
    .select()
    .from(serviceRequests)
    .where(eq(serviceRequests.id, requestId))
    .limit(1);
  if (!current) throw notFound('Request');
  if (current.status === 'scheduled' && current.jobId === jobId) return;
  const [updated] = await db
    .update(serviceRequests)
    .set({ status: 'scheduled', jobId, handledById: staffId, handledAt: new Date() })
    .where(and(eq(serviceRequests.id, requestId), eq(serviceRequests.status, 'new')))
    .returning({ id: serviceRequests.id });
  if (!updated) throw conflict('This request was already handled');
}

// ---------------------------------------------------------------------------
// Client app (always scoped to the signed-in customer)
// ---------------------------------------------------------------------------

export async function createPortalRequest(
  tx: DbOrTx,
  request: FastifyRequest | null,
  portal: { portalUserId: string; customerId: string },
  input: z.output<typeof portalServiceRequestCreateSchema>,
): Promise<PortalServiceRequestDto> {
  const { customerId } = portal;
  // One request at a time per customer, so the daily limit can't be raced.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`service_requests:${customerId}`}))`,
  );
  const [recent] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(serviceRequests)
    .where(
      and(
        eq(serviceRequests.customerId, customerId),
        gt(serviceRequests.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
      ),
    );
  if ((recent?.n ?? 0) >= PORTAL_REQUESTS_PER_DAY) {
    throw new AppError(
      429,
      'rate_limited',
      'You have sent many requests today. Please call our office or try again tomorrow.',
    );
  }

  const property = await getActivePortalProperty(tx, customerId, input.propertyId);
  let unit: typeof equipment.$inferSelect | null = null;
  if (input.equipmentId) {
    const [row] = await tx
      .select({ item: equipment, propertyCustomerId: properties.customerId })
      .from(equipment)
      .innerJoin(properties, eq(properties.id, equipment.propertyId))
      .where(and(eq(equipment.id, input.equipmentId), eq(properties.customerId, customerId)))
      .limit(1);
    if (!row) throw notFound('Equipment');
    if (row.item.propertyId !== property.id) {
      throw badRequest('Some fields are not valid', {
        equipmentId: ['This equipment is at a different address'],
      });
    }
    unit = row.item;
  }

  const [created] = await tx
    .insert(serviceRequests)
    .values({
      customerId,
      portalUserId: portal.portalUserId,
      propertyId: property.id,
      equipmentId: unit?.id ?? null,
      kind: input.kind,
      description: input.description,
      // Stable keys (translated when shown) plus the person's note; older apps send one free text.
      preferredTimes: encodePreferredTimes(input.preferredTimeSlots ?? [], input.preferredTimesNote ?? input.preferredTimes),
    })
    .returning();
  await audit(tx, request, {
    action: 'service_request.created',
    entityType: 'service_request',
    entityId: created!.id,
    metadata: { customerId, kind: input.kind },
  });
  return toPortalServiceRequestDto({ request: created!, property, equipment: unit });
}

export async function listPortalRequests(
  db: DbOrTx,
  customerId: string,
  query: PageQuery,
): Promise<Page<PortalServiceRequestDto>> {
  const rows = await joinedSelect(db)
    .where(and(eq(serviceRequests.customerId, customerId), newestFirst(query.cursor)))
    .orderBy(desc(createdMs), desc(serviceRequests.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toPortalServiceRequestDto),
    nextCursor:
      rows.length > query.limit && last ? encodeCursor([last.createdMs, last.request.id]) : null,
  };
}

export async function getPortalRequest(
  db: DbOrTx,
  customerId: string,
  id: string,
): Promise<PortalServiceRequestDto> {
  const [row] = await joinedSelect(db)
    .where(and(eq(serviceRequests.id, id), eq(serviceRequests.customerId, customerId)))
    .limit(1);
  if (!row) throw notFound('Request');
  return toPortalServiceRequestDto(row);
}

export async function cancelPortalRequest(
  tx: DbOrTx,
  request: FastifyRequest | null,
  customerId: string,
  id: string,
): Promise<void> {
  const [current] = await tx
    .select({ status: serviceRequests.status })
    .from(serviceRequests)
    .where(and(eq(serviceRequests.id, id), eq(serviceRequests.customerId, customerId)))
    .limit(1);
  if (!current) throw notFound('Request');
  const [updated] = await tx
    .update(serviceRequests)
    .set({ status: 'canceled' })
    .where(
      and(
        eq(serviceRequests.id, id),
        eq(serviceRequests.customerId, customerId),
        eq(serviceRequests.status, 'new'),
      ),
    )
    .returning({ id: serviceRequests.id });
  if (!updated)
    throw conflict(
      'This request is already being handled by our office and can no longer be canceled',
    );
  await audit(tx, request, {
    action: 'service_request.canceled',
    entityType: 'service_request',
    entityId: id,
    metadata: { customerId },
  });
}
