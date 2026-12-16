import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { id, timestamps, ts } from './columns';
import {
  attachmentOwnerTypeEnum,
  findingResultEnum,
  jobEventTypeEnum,
  jobStatusEnum,
  jobTypeEnum,
  serviceRequestKindEnum,
  serviceRequestStatusEnum,
} from './enums';
import { memberships } from './billing';
import { customers, equipment, portalUsers, properties } from './customers';
import { staffUsers } from './staff';

/** A visit requested by a customer from the client app; the office turns it into a job. */
export const serviceRequests = pgTable(
  'service_requests',
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    portalUserId: uuid().references(() => portalUsers.id, { onDelete: 'set null' }),
    propertyId: uuid().references(() => properties.id, { onDelete: 'set null' }),
    equipmentId: uuid().references(() => equipment.id, { onDelete: 'set null' }),
    kind: serviceRequestKindEnum().notNull(),
    status: serviceRequestStatusEnum().notNull().default('new'),
    description: text().notNull(),
    /** Free text or ISO dates the customer prefers. */
    preferredTimes: text(),
    handledById: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
    handledAt: ts(),
    declineReason: text(),
    /** The job the office created from this request (jobs is declared below: lazy reference). */
    jobId: uuid().references((): AnyPgColumn => jobs.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    index('service_requests_status_idx').on(t.status),
    index('service_requests_customer_idx').on(t.customerId),
    index('service_requests_job_idx').on(t.jobId),
  ],
);

export const jobs = pgTable(
  'jobs',
  {
    id: id(),
    /** Human job number shown everywhere (J-1001). */
    number: integer().generatedAlwaysAsIdentity({ startWith: 1001 }).notNull(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    propertyId: uuid()
      .notNull()
      .references(() => properties.id, { onDelete: 'restrict' }),
    serviceRequestId: uuid().references(() => serviceRequests.id, { onDelete: 'set null' }),
    /** Maintenance visit under a membership (billing.ts; a deleted membership leaves the job in place). */
    membershipId: uuid().references((): AnyPgColumn => memberships.id, { onDelete: 'set null' }),
    type: jobTypeEnum().notNull(),
    status: jobStatusEnum().notNull().default('unscheduled'),
    /** Short title: "No cooling upstairs". */
    summary: text().notNull(),
    /** Details for the technician. */
    description: text(),
    /** Arrival window start / end. */
    scheduledStart: ts(),
    scheduledEnd: ts(),
    /** Expected time on site in minutes, for conflict detection. */
    estimatedMinutes: integer().notNull().default(60),
    /** Diagnostic visit: the diagnostic fee rule applies. */
    diagnosticVisit: boolean().notNull().default(true),
    emergency: boolean().notNull().default(false),
    /** Set when the job starts (from the start time) and can be corrected by the office. */
    afterHours: boolean().notNull().default(false),
    /** True once the office set `afterHours` by hand; starting the job then keeps the office's value. */
    afterHoursOverridden: boolean().notNull().default(false),
    enRouteAt: ts(),
    startedAt: ts(),
    /** Set while the technician has paused an in-progress job (status stays in_progress). */
    pausedAt: ts(),
    completedAt: ts(),
    canceledAt: ts(),
    cancelReason: text(),
    /** What the technician wrote when finishing; shown to the customer. */
    workSummary: text(),
    /** Internal notes, never shown to the customer. */
    internalNotes: text(),
    createdById: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('jobs_number_key').on(t.number),
    index('jobs_schedule_idx').on(t.scheduledStart),
    index('jobs_customer_idx').on(t.customerId),
    index('jobs_status_idx').on(t.status),
    // Property history checks, QR access checks and reminders join jobs by property; membership screens by membership.
    index('jobs_property_idx').on(t.propertyId),
    index('jobs_membership_idx').on(t.membershipId),
    check('jobs_estimated_minutes_check', sql`${t.estimatedMinutes} > 0`),
  ],
);

/** Technicians assigned to a job (one or several). */
export const jobAssignments = pgTable(
  'job_assignments',
  {
    jobId: uuid()
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    staffUserId: uuid()
      .notNull()
      .references(() => staffUsers.id, { onDelete: 'restrict' }),
    isLead: boolean().notNull().default(false),
    assignedAt: ts().notNull().defaultNow(),
    assignedById: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.staffUserId] }), index('job_assignments_staff_idx').on(t.staffUserId)],
);

/** Timeline of a job: scheduled, en route, started, completed... Append-only. */
export const jobEvents = pgTable(
  'job_events',
  {
    id: id(),
    jobId: uuid()
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    type: jobEventTypeEnum().notNull(),
    staffUserId: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
    note: text(),
    latitude: numeric({ precision: 9, scale: 6, mode: 'number' }),
    longitude: numeric({ precision: 9, scale: 6, mode: 'number' }),
    at: ts().notNull().defaultNow(),
  },
  (t) => [index('job_events_job_idx').on(t.jobId, t.at)],
);

/**
 * What the technician found on one piece of equipment during a job.
 * `checklist` is an array of { item, result: ok|attention|repair, note? }.
 */
export const findings = pgTable(
  'findings',
  {
    id: id(),
    jobId: uuid()
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    equipmentId: uuid().references(() => equipment.id, { onDelete: 'set null' }),
    overall: findingResultEnum().notNull().default('ok'),
    checklist: jsonb()
      .$type<{ item: string; result: 'ok' | 'attention' | 'repair'; note?: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Readings: suction/head pressure, temps, amps... */
    readings: jsonb().$type<Record<string, string | number>>().notNull().default(sql`'{}'::jsonb`),
    notes: text(),
    visibleToCustomer: boolean().notNull().default(true),
    createdById: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [index('findings_job_idx').on(t.jobId), index('findings_equipment_idx').on(t.equipmentId)],
);

/**
 * Photos and files. The bytes live in object storage (S3/R2, or local disk in
 * development); this row holds metadata only. EXIF/GPS is stripped on upload.
 */
export const attachments = pgTable(
  'attachments',
  {
    id: id(),
    ownerType: attachmentOwnerTypeEnum().notNull(),
    ownerId: uuid().notNull(),
    /** Denormalized for fast "everything for this customer" queries and access checks. */
    customerId: uuid().references(() => customers.id, { onDelete: 'cascade' }),
    jobId: uuid().references(() => jobs.id, { onDelete: 'set null' }),
    equipmentId: uuid().references(() => equipment.id, { onDelete: 'set null' }),
    storageKey: text().notNull(),
    /** Small preview (480px JPEG) for photos; null for other files. */
    thumbStorageKey: text(),
    contentType: text().notNull(),
    byteSize: integer().notNull(),
    sha256: text().notNull(),
    width: integer(),
    height: integer(),
    caption: text(),
    visibleToCustomer: boolean().notNull().default(true),
    uploadedByStaffId: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
    uploadedByPortalUserId: uuid().references(() => portalUsers.id, { onDelete: 'set null' }),
    createdAt: ts().notNull().defaultNow(),
  },
  (t) => [
    index('attachments_owner_idx').on(t.ownerType, t.ownerId),
    index('attachments_customer_idx').on(t.customerId),
    index('attachments_job_idx').on(t.jobId),
    index('attachments_equipment_idx').on(t.equipmentId),
    uniqueIndex('attachments_storage_key').on(t.storageKey),
  ],
);
