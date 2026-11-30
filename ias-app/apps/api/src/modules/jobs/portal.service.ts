/**
 * The customer's view of their visits in the client app. Every query is
 * scoped by the signed-in customer's id; anything else is a 404. Internal
 * notes, access notes, the technician's description and cancel reasons are
 * never selected into the response.
 */
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import {
  OPEN_JOB_STATUSES,
  PORTAL_TIMELINE_EVENT_TYPES,
  type Page,
  type PortalVisitDetailDto,
  type PortalVisitDto,
  type PortalVisitsQuery,
} from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import { attachments, equipment, findings, jobEvents, jobs, properties } from '../../db/schema';
import { notFound } from '../../lib/errors';
import {
  toPortalVisitDetailDto,
  toPortalVisitDto,
  type AttachmentRow,
  type FindingRow,
} from './dto';
import { decodeCursor, encodeCursor, epochMicros, loadTechnicians } from './service';

const addressColumns = {
  id: properties.id,
  label: properties.label,
  line1: properties.line1,
  line2: properties.line2,
  city: properties.city,
  state: properties.state,
  zip: properties.zip,
};

/** Largest bigint: puts visits without a date after the dated ones. */
const NO_DATE_KEY = sql`9223372036854775807::bigint`;

export async function listPortalVisits(
  db: DbOrTx,
  customerId: string,
  query: PortalVisitsQuery,
): Promise<Page<PortalVisitDto>> {
  const upcoming = query.scope === 'upcoming';
  // Upcoming: soonest first, undated last. Past: most recently finished first.
  const sortKey = upcoming
    ? sql`coalesce(${epochMicros(sql`${jobs.scheduledStart}`)}, ${NO_DATE_KEY})`
    : epochMicros(sql`coalesce(${jobs.completedAt}, ${jobs.canceledAt}, ${jobs.updatedAt})`);
  const conditions: (SQL | undefined)[] = [
    eq(jobs.customerId, customerId),
    upcoming
      ? inArray(jobs.status, [...OPEN_JOB_STATUSES])
      : inArray(jobs.status, ['completed', 'canceled']),
  ];
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      upcoming
        ? sql`(${sortKey}, ${jobs.id}) > (${cursor.sortKey}::bigint, ${cursor.id}::uuid)`
        : sql`(${sortKey}, ${jobs.id}) < (${cursor.sortKey}::bigint, ${cursor.id}::uuid)`,
    );
  }
  const rows = await db
    .select({ job: jobs, property: addressColumns, sortKey: sql<string>`${sortKey}::text` })
    .from(jobs)
    .innerJoin(properties, eq(properties.id, jobs.propertyId))
    .where(and(...conditions))
    .orderBy(...(upcoming ? [asc(sortKey), asc(jobs.id)] : [desc(sortKey), desc(jobs.id)]))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const techs = await loadTechnicians(
    db,
    page.map((r) => r.job.id),
  );
  const last = page[page.length - 1];
  return {
    items: page.map((r) => toPortalVisitDto(r.job, r.property, techs.get(r.job.id) ?? [])),
    nextCursor: rows.length > query.limit && last ? encodeCursor(last.sortKey, last.job.id) : null,
  };
}

/** Photos the customer may see: marked visible, and (for finding photos) on a visible finding. */
function visiblePhotos(photos: AttachmentRow[], visibleFindingIds: Set<string>): AttachmentRow[] {
  return photos.filter(
    (p) =>
      p.visibleToCustomer &&
      (p.ownerType === 'job' || (p.ownerType === 'finding' && visibleFindingIds.has(p.ownerId))),
  );
}

export async function getPortalVisit(
  db: DbOrTx,
  customerId: string,
  jobId: string,
): Promise<PortalVisitDetailDto> {
  const [row] = await db
    .select({ job: jobs, property: addressColumns })
    .from(jobs)
    .innerJoin(properties, eq(properties.id, jobs.propertyId))
    .where(and(eq(jobs.id, jobId), eq(jobs.customerId, customerId)));
  if (!row) throw notFound('Visit');
  const { job } = row;

  const [techs, events, findingRows, photoRows] = await Promise.all([
    loadTechnicians(db, [job.id]),
    db
      .select({ type: jobEvents.type, at: jobEvents.at })
      .from(jobEvents)
      .where(
        and(eq(jobEvents.jobId, job.id), inArray(jobEvents.type, [...PORTAL_TIMELINE_EVENT_TYPES])),
      )
      .orderBy(asc(jobEvents.at), asc(jobEvents.id)),
    db
      .select({
        finding: findings,
        equipment: { id: equipment.id, name: equipment.name, type: equipment.type },
      })
      .from(findings)
      .leftJoin(equipment, eq(equipment.id, findings.equipmentId))
      .where(and(eq(findings.jobId, job.id), eq(findings.visibleToCustomer, true)))
      .orderBy(asc(findings.createdAt)),
    db
      .select()
      .from(attachments)
      .where(
        and(
          eq(attachments.jobId, job.id),
          eq(attachments.customerId, customerId),
          eq(attachments.visibleToCustomer, true),
          inArray(attachments.ownerType, ['job', 'finding']),
        ),
      )
      .orderBy(asc(attachments.createdAt)),
  ]);

  const visibleFindingIds = new Set(findingRows.map((f) => f.finding.id));
  return toPortalVisitDetailDto({
    job,
    property: row.property,
    technicians: techs.get(job.id) ?? [],
    timeline: events.map((e) => ({
      type: e.type as (typeof PORTAL_TIMELINE_EVENT_TYPES)[number],
      at: e.at.toISOString(),
    })),
    findings: findingRows.map((f) => ({
      finding: f.finding as FindingRow,
      equipment: f.equipment,
    })),
    photos: visiblePhotos(photoRows, visibleFindingIds),
  });
}

/**
 * A file the customer may download: theirs, marked visible, and not hidden
 * behind a finding the office kept private. Anything else is a 404.
 */
export async function getPortalAttachment(
  db: DbOrTx,
  customerId: string,
  attachmentId: string,
): Promise<AttachmentRow> {
  const [row] = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.id, attachmentId), eq(attachments.customerId, customerId)));
  if (!row || !row.visibleToCustomer) throw notFound('File');
  if (row.ownerType === 'finding') {
    const [finding] = await db
      .select({ visible: findings.visibleToCustomer })
      .from(findings)
      .where(eq(findings.id, row.ownerId));
    if (!finding?.visible) throw notFound('File');
  }
  if (row.jobId) {
    const [job] = await db
      .select({ customerId: jobs.customerId })
      .from(jobs)
      .where(eq(jobs.id, row.jobId));
    if (job && job.customerId !== customerId) throw notFound('File');
  }
  return row;
}
