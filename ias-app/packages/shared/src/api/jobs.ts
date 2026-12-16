/**
 * API contract: jobs, schedule, technician workflow, findings, photos and the
 * customer's view of their visits.
 *
 * Request schemas are validated by the API with `parse(schema, input)`; the
 * apps reuse them for forms. Response DTO types describe exactly what the API
 * returns (never raw database rows).
 */
import { z } from 'zod';
import {
  FINDING_RESULTS,
  JOB_STATUSES,
  JOB_TYPES,
  type CustomerType,
  type County,
  type EquipmentType,
  type EstimateStatus,
  type FindingResult,
  type JobEventType,
  type JobStatus,
  type JobType,
  type Language,
  type MembershipPlan,
  type MembershipStatus,
} from '../enums';
import { dateSchema, dateTimeSchema, idSchema, pageQuerySchema } from './common';
import type { EquipmentCreateInput, EquipmentDto, EquipmentUpdateInput } from './customers';

// ---------------------------------------------------------------------------
// Limits and helpers
// ---------------------------------------------------------------------------

/** Longest arrival window the office can book (catches typos such as a wrong day). */
export const MAX_WINDOW_HOURS = 24;
/** Widest range the calendar returns in one request. */
export const CALENDAR_MAX_DAYS = 31;
/** Photo uploads: per file and per request. */
export const PHOTO_MAX_BYTES = 15 * 1024 * 1024;
export const PHOTO_MAX_FILES = 10;
/** Most technicians on one job. */
export const MAX_TECHNICIANS_PER_JOB = 10;

/** 1001 -> "J-1001" */
export function formatJobNumber(number: number): string {
  return `J-${number}`;
}

/** Statuses in which a job is still open (not completed or canceled). */
export const OPEN_JOB_STATUSES = [
  'unscheduled',
  'scheduled',
  'en_route',
  'in_progress',
] as const satisfies readonly JobStatus[];

/** Statuses that block a technician's time on the schedule (used for overlap warnings). */
export const BUSY_JOB_STATUSES = [
  'scheduled',
  'en_route',
  'in_progress',
] as const satisfies readonly JobStatus[];

/** Optional free text: trimmed, empty becomes null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const uniqueIds = (max: number) =>
  z
    .array(idSchema)
    .max(max)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: 'Each technician can only be listed once',
    });

/** Comma-separated query values, e.g. ?status=scheduled,en_route */
const commaList = <T extends z.ZodType<unknown, string>>(item: T) =>
  z
    .string()
    .max(1000)
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(item).max(20));

const booleanField = z
  .enum(['true', 'false', '1', '0', 'on', 'off'])
  .transform((v) => v === 'true' || v === '1' || v === 'on');

function checkWindow(value: { start: string; end: string }, ctx: z.RefinementCtx): void {
  const start = Date.parse(value.start);
  const end = Date.parse(value.end);
  if (!(end > start)) {
    ctx.addIssue({ code: 'custom', path: ['end'], message: 'The window must end after it starts' });
  } else if (end - start > MAX_WINDOW_HOURS * 60 * 60 * 1000) {
    ctx.addIssue({
      code: 'custom',
      path: ['end'],
      message: `A window can't be longer than ${MAX_WINDOW_HOURS} hours`,
    });
  }
}

const coordinates = {
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
};

// ---------------------------------------------------------------------------
// Office: create, edit, schedule, cancel, assign
// ---------------------------------------------------------------------------

/** Arrival window: the technician arrives between start and end. */
export const scheduleWindowSchema = z
  .object({ start: dateTimeSchema, end: dateTimeSchema })
  .superRefine(checkWindow);
export type ScheduleWindowInput = z.infer<typeof scheduleWindowSchema>;

export const createJobSchema = z.object({
  customerId: idSchema,
  /** Must be one of the customer's addresses. */
  propertyId: idSchema,
  type: z.enum(JOB_TYPES),
  summary: z.string().trim().min(1, 'Add a short summary').max(200),
  description: optionalText(5000),
  internalNotes: optionalText(5000),
  /** Default: true for the "emergency" type. */
  emergency: z.boolean().optional(),
  /** Default: true for service calls and emergencies (the diagnostic fee rule applies). */
  diagnosticVisit: z.boolean().optional(),
  /** Expected time on site; default 60. */
  estimatedMinutes: z.number().int().min(15).max(1440).optional(),
  /** Leave out to create the job as "unscheduled". */
  window: scheduleWindowSchema.optional(),
  technicianIds: uniqueIds(MAX_TECHNICIANS_PER_JOB).optional(),
  /** Book even when a technician's schedule overlaps (after the UI warned). */
  force: z.boolean().optional(),
  /** The customer's visit request this job answers; it is marked as scheduled. */
  serviceRequestId: idSchema.optional(),
  /** Membership this visit belongs to (maintenance visits are counted on completion). */
  membershipId: idSchema.optional(),
});
export type CreateJobInput = z.infer<typeof createJobSchema>;

export const updateJobSchema = z
  .object({
    type: z.enum(JOB_TYPES).optional(),
    summary: z.string().trim().min(1, 'Add a short summary').max(200).optional(),
    description: optionalText(5000),
    internalNotes: optionalText(5000),
    emergency: z.boolean().optional(),
    diagnosticVisit: z.boolean().optional(),
    /** Office override of the after-hours flag (audited). */
    afterHours: z.boolean().optional(),
    estimatedMinutes: z.number().int().min(15).max(1440).optional(),
    propertyId: idSchema.optional(),
    membershipId: idSchema.nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' });
export type UpdateJobInput = z.infer<typeof updateJobSchema>;

export const scheduleJobSchema = z
  .object({
    start: dateTimeSchema,
    end: dateTimeSchema,
    /** Replaces the job's technicians. The first one is the lead unless the current lead stays. */
    technicianIds: uniqueIds(MAX_TECHNICIANS_PER_JOB),
    force: z.boolean().optional(),
  })
  .superRefine(checkWindow);
export type ScheduleJobInput = z.infer<typeof scheduleJobSchema>;

export const cancelJobSchema = z.object({
  reason: z.string().trim().min(1, 'Say why the job is canceled').max(500),
});
export type CancelJobInput = z.infer<typeof cancelJobSchema>;

/**
 * POST /team/jobs/:id/reopen (jobs.schedule): a canceled job comes back as
 * `scheduled` when its window is still ahead, otherwise as `unscheduled` with
 * the window cleared. No body; answers the JobDto. Refused (409) unless the
 * job is canceled, or while a non-void invoice exists for it. The customer
 * gets the "visit scheduled" message again when the window is kept.
 */
export const JOB_REOPEN_PATH = (id: string): string => `/team/jobs/${id}/reopen`;

export const addAssignmentSchema = z.object({
  staffUserId: idSchema,
  isLead: z.boolean().optional(),
  force: z.boolean().optional(),
});
export type AddAssignmentInput = z.infer<typeof addAssignmentSchema>;

export const setLeadSchema = z.object({ staffUserId: idSchema });
export type SetLeadInput = z.infer<typeof setLeadSchema>;

export const assignmentParams = z.object({ id: idSchema, staffUserId: idSchema });

export const listJobsQuerySchema = pageQuerySchema.extend({
  /** One or more statuses, comma-separated. */
  status: commaList(z.enum(JOB_STATUSES)).optional(),
  /** Jobs whose window overlaps [from, to). */
  from: dateTimeSchema.optional(),
  to: dateTimeSchema.optional(),
  technicianId: idSchema.optional(),
  customerId: idSchema.optional(),
});
export type ListJobsQuery = z.infer<typeof listJobsQuerySchema>;

/** Check a proposed window for overlaps before booking it (no changes are made). */
export const conflictCheckQuerySchema = z
  .object({
    start: dateTimeSchema,
    end: dateTimeSchema,
    technicianIds: commaList(idSchema),
    /** The job being rescheduled, so it doesn't conflict with itself (its duration and emergency flag are used). */
    jobId: idSchema.optional(),
    estimatedMinutes: z.coerce.number().int().min(15).max(1440).optional(),
    /** For new jobs: check the emergency dispatch hours too. */
    emergency: booleanField.optional(),
  })
  .superRefine(checkWindow);
export type ConflictCheckQuery = z.infer<typeof conflictCheckQuerySchema>;

export const calendarQuerySchema = z
  .object({
    from: dateTimeSchema,
    to: dateTimeSchema,
    technicianId: idSchema.optional(),
  })
  .superRefine((v, ctx) => {
    const from = Date.parse(v.from);
    const to = Date.parse(v.to);
    if (!(to > from))
      ctx.addIssue({ code: 'custom', path: ['to'], message: '"to" must be after "from"' });
    else if (to - from > CALENDAR_MAX_DAYS * 24 * 60 * 60 * 1000)
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `Show at most ${CALENDAR_MAX_DAYS} days at a time`,
      });
  });
export type CalendarQuery = z.infer<typeof calendarQuerySchema>;

// ---------------------------------------------------------------------------
// Technician workflow
// ---------------------------------------------------------------------------

/** Body for en-route / start / resume. Location is optional (phone GPS). */
export const jobActionSchema = z.object({ ...coordinates });
export type JobActionInput = z.infer<typeof jobActionSchema>;

export const pauseJobSchema = z.object({
  reason: optionalText(500),
  ...coordinates,
});
export type PauseJobInput = z.infer<typeof pauseJobSchema>;

export const completeJobSchema = z.object({
  /** What was done; the customer sees it. */
  workSummary: z.string().trim().min(1, 'Describe the work done').max(5000),
  ...coordinates,
});
export type CompleteJobInput = z.infer<typeof completeJobSchema>;

export const myJobsQuerySchema = z.object({
  /** Local day (America/New_York). Default: today. */
  date: dateSchema.optional(),
});
export type MyJobsQuery = z.infer<typeof myJobsQuerySchema>;

// ---------------------------------------------------------------------------
// On-site equipment
// ---------------------------------------------------------------------------

/**
 * POST /jobs/:id/equipment adds a piece of equipment at the job's address or
 * updates one. With `equipmentId` the rest of the body is validated with
 * `equipmentUpdateSchema`; without it, with `equipmentCreateSchema` (both from
 * the customers contract, so the technician app and the office validate alike).
 */
export const jobEquipmentTargetSchema = z.object({ equipmentId: idSchema.optional() });
export type JobEquipmentInput =
  | ({ equipmentId?: undefined } & EquipmentCreateInput)
  | ({ equipmentId: string } & EquipmentUpdateInput);

// ---------------------------------------------------------------------------
// Findings (inspection results)
// ---------------------------------------------------------------------------

export const checklistItemSchema = z.object({
  /** A key from DEFAULT_MAINTENANCE_CHECKLIST or free text. */
  item: z.string().trim().min(1).max(100),
  result: z.enum(FINDING_RESULTS),
  note: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .transform((v) => (v ? v : undefined)),
});
export type ChecklistItemInput = z.infer<typeof checklistItemSchema>;

/** Readings such as suction pressure or supply temperature: { "suction_psi": 118 }. */
export const readingsSchema = z
  .record(
    z.string().trim().min(1).max(60),
    z.union([z.number().finite(), z.string().trim().max(100)]),
  )
  .refine((r) => Object.keys(r).length <= 40, { message: 'Too many readings (40 at most)' });

export const createFindingSchema = z.object({
  /** Equipment at the job's address; null for general findings. */
  equipmentId: idSchema.nullable().optional(),
  /** Default: the worst result in the checklist (or ok). */
  overall: z.enum(FINDING_RESULTS).optional(),
  checklist: z.array(checklistItemSchema).max(60).default([]),
  readings: readingsSchema.default({}),
  notes: optionalText(5000),
  visibleToCustomer: z.boolean().optional(),
});
export type CreateFindingInput = z.infer<typeof createFindingSchema>;

export const updateFindingSchema = z
  .object({
    equipmentId: idSchema.nullable().optional(),
    overall: z.enum(FINDING_RESULTS).optional(),
    checklist: z.array(checklistItemSchema).max(60).optional(),
    readings: readingsSchema.optional(),
    notes: optionalText(5000),
    visibleToCustomer: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' });
export type UpdateFindingInput = z.infer<typeof updateFindingSchema>;

export const findingParams = z.object({ id: idSchema, findingId: idSchema });

/** Worst result wins: repair > attention > ok. */
export function worstFindingResult(results: readonly FindingResult[]): FindingResult {
  if (results.includes('repair')) return 'repair';
  if (results.includes('attention')) return 'attention';
  return 'ok';
}

export interface ChecklistTemplateItem {
  key: string;
  label: { en: string; es: string };
}

/** Default maintenance checklist the technician app offers for each piece of equipment. */
export const DEFAULT_MAINTENANCE_CHECKLIST: readonly ChecklistTemplateItem[] = [
  { key: 'filter', label: { en: 'Air filter', es: 'Filtro de aire' } },
  { key: 'evaporator_coil', label: { en: 'Evaporator coil', es: 'Serpentín del evaporador' } },
  { key: 'condenser_coil', label: { en: 'Condenser coil', es: 'Serpentín del condensador' } },
  { key: 'drain_line_pan', label: { en: 'Drain line & pan', es: 'Línea de drenaje y bandeja' } },
  {
    key: 'refrigerant_pressures',
    label: { en: 'Refrigerant pressures', es: 'Presiones del refrigerante' },
  },
  { key: 'capacitor', label: { en: 'Capacitor', es: 'Capacitor' } },
  { key: 'contactor', label: { en: 'Contactor', es: 'Contactor' } },
  { key: 'blower_motor', label: { en: 'Blower motor', es: 'Motor del soplador (blower)' } },
  {
    key: 'condenser_fan_motor',
    label: { en: 'Condenser fan motor', es: 'Motor del ventilador del condensador' },
  },
  { key: 'compressor_amps', label: { en: 'Compressor amps', es: 'Amperaje del compresor' } },
  { key: 'thermostat', label: { en: 'Thermostat', es: 'Termostato' } },
  {
    key: 'electrical_connections',
    label: { en: 'Electrical connections', es: 'Conexiones eléctricas' },
  },
  {
    key: 'ductwork_insulation',
    label: { en: 'Ductwork & insulation', es: 'Ductos y aislamiento' },
  },
];

export interface ReadingTemplateItem {
  key: string;
  unit: string;
  label: { en: string; es: string };
}

/** Common readings offered next to the checklist. */
export const DEFAULT_READINGS: readonly ReadingTemplateItem[] = [
  { key: 'suction_psi', unit: 'psi', label: { en: 'Suction pressure', es: 'Presión de succión' } },
  { key: 'head_psi', unit: 'psi', label: { en: 'Head pressure', es: 'Presión de descarga' } },
  { key: 'superheat_f', unit: '°F', label: { en: 'Superheat', es: 'Sobrecalentamiento' } },
  { key: 'subcooling_f', unit: '°F', label: { en: 'Subcooling', es: 'Subenfriamiento' } },
  {
    key: 'supply_temp_f',
    unit: '°F',
    label: { en: 'Supply air temperature', es: 'Temperatura de suministro' },
  },
  {
    key: 'return_temp_f',
    unit: '°F',
    label: { en: 'Return air temperature', es: 'Temperatura de retorno' },
  },
  {
    key: 'compressor_amps',
    unit: 'A',
    label: { en: 'Compressor amps', es: 'Amperaje del compresor' },
  },
  { key: 'capacitor_uf', unit: 'µF', label: { en: 'Capacitor', es: 'Capacitor' } },
];

/**
 * Checklist for the "general findings" of a visit: ductwork, drains, thermostat, electrical, air
 * quality — anything not tied to one unit. Shares keys with the unit checklist where they overlap.
 */
export const DEFAULT_GENERAL_CHECKLIST: readonly ChecklistTemplateItem[] = [
  ...['thermostat', 'ductwork_insulation', 'drain_line_pan', 'electrical_connections'].map(
    (key) => DEFAULT_MAINTENANCE_CHECKLIST.find((c) => c.key === key) as ChecklistTemplateItem,
  ),
  { key: 'vents_registers', label: { en: 'Vents & registers', es: 'Rejillas y difusores' } },
  { key: 'air_quality', label: { en: 'Air quality & humidity', es: 'Calidad del aire y humedad' } },
];

/** Label for a checklist item key in the given language (free-text items are returned as typed). */
export function checklistItemLabel(item: string, language: Language): string {
  return (
    (DEFAULT_MAINTENANCE_CHECKLIST.find((c) => c.key === item) ?? DEFAULT_GENERAL_CHECKLIST.find((c) => c.key === item))
      ?.label[language] ?? item
  );
}

// ---------------------------------------------------------------------------
// Photos and attachments
// ---------------------------------------------------------------------------

/**
 * Text fields sent with the photos in the multipart form (POST /jobs/:id/photos).
 * File fields may use any name; every file in the form is treated as a photo.
 */
export const photoUploadFieldsSchema = z.object({
  equipmentId: idSchema.optional(),
  findingId: idSchema.optional(),
  caption: optionalText(500),
  visibleToCustomer: booleanField.optional(),
});
export type PhotoUploadFields = z.infer<typeof photoUploadFieldsSchema>;

export const updateAttachmentSchema = z
  .object({
    caption: optionalText(500),
    visibleToCustomer: z.boolean().optional(),
  })
  .refine((v) => v.caption !== undefined || v.visibleToCustomer !== undefined, {
    message: 'Nothing to update',
  });
export type UpdateAttachmentInput = z.infer<typeof updateAttachmentSchema>;

export const attachmentFileQuerySchema = z.object({
  size: z.enum(['thumb', 'full']).default('full'),
});

// ---------------------------------------------------------------------------
// Client app (portal)
// ---------------------------------------------------------------------------

export const portalVisitsQuerySchema = pageQuerySchema.extend({
  /** upcoming: not finished yet, soonest first. past: completed or canceled, newest first. */
  scope: z.enum(['upcoming', 'past']).default('upcoming'),
});
export type PortalVisitsQuery = z.infer<typeof portalVisitsQuerySchema>;

// ---------------------------------------------------------------------------
// Response DTOs (team app)
// ---------------------------------------------------------------------------

export interface JobWindowDto {
  start: string;
  end: string;
}

export interface JobTechnicianDto {
  id: string;
  name: string;
  firstName: string;
  /** Calendar color, e.g. "#0EA5E9". */
  color: string;
  isLead: boolean;
}

export interface JobDto {
  id: string;
  number: number;
  /** "J-1001" */
  displayNumber: string;
  customerId: string;
  propertyId: string;
  serviceRequestId: string | null;
  membershipId: string | null;
  type: JobType;
  status: JobStatus;
  summary: string;
  description: string | null;
  /** Staff only. */
  internalNotes: string | null;
  window: JobWindowDto | null;
  estimatedMinutes: number;
  diagnosticVisit: boolean;
  emergency: boolean;
  afterHours: boolean;
  /** The office set afterHours by hand. */
  afterHoursOverridden: boolean;
  enRouteAt: string | null;
  startedAt: string | null;
  /** Set while paused (status stays in_progress). */
  pausedAt: string | null;
  completedAt: string | null;
  canceledAt: string | null;
  cancelReason: string | null;
  workSummary: string | null;
  technicians: JobTechnicianDto[];
  createdAt: string;
  updatedAt: string;
}

export interface JobAddressDto {
  id: string;
  label: string | null;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  zip: string;
}

/** Compact job for lists, the calendar, "my jobs" and the dashboard. */
export interface JobSummaryDto {
  id: string;
  number: number;
  displayNumber: string;
  type: JobType;
  status: JobStatus;
  summary: string;
  emergency: boolean;
  window: JobWindowDto | null;
  estimatedMinutes: number;
  paused: boolean;
  customer: { id: string; displayName: string; type: CustomerType; phone: string | null };
  property: JobAddressDto;
  technicians: JobTechnicianDto[];
  createdAt: string;
  completedAt: string | null;
}

export interface JobCustomerDto {
  id: string;
  displayName: string;
  type: CustomerType;
  phone: string | null;
  email: string | null;
  language: Language;
}

export interface JobPropertyDto extends JobAddressDto {
  county: County;
  latitude: number | null;
  longitude: number | null;
  /** Gate code, pets, parking. Staff only. */
  accessNotes: string | null;
}

/** Same shape as the customers module's equipment. */
export type JobEquipmentDto = EquipmentDto;

export interface JobMembershipBadgeDto {
  plan: MembershipPlan;
  status: MembershipStatus;
  startedAt: string;
}

export interface JobEstimateSummaryDto {
  id: string;
  number: number;
  /** "E-1001" */
  displayNumber: string;
  title: string;
  status: EstimateStatus;
  sentAt: string | null;
  signedAt: string | null;
  createdAt: string;
}

export interface ChecklistItemDto {
  item: string;
  result: FindingResult;
  note?: string;
}

export interface FindingDto {
  id: string;
  jobId: string;
  equipmentId: string | null;
  overall: FindingResult;
  checklist: ChecklistItemDto[];
  readings: Record<string, string | number>;
  notes: string | null;
  visibleToCustomer: boolean;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AttachmentDto {
  id: string;
  jobId: string | null;
  equipmentId: string | null;
  findingId: string | null;
  caption: string | null;
  visibleToCustomer: boolean;
  contentType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  uploadedByStaffId: string | null;
  createdAt: string;
  /** Path under the API prefix, e.g. "/team/attachments/<id>/file" (use the api client's url()). */
  url: string;
  thumbUrl: string;
}

/** Everything the technician (or the office) sees for one job. */
export interface JobDetailDto extends JobDto {
  customer: JobCustomerDto;
  property: JobPropertyDto;
  equipment: JobEquipmentDto[];
  /** Deep Freeze / Glacier badge, or null. */
  membership: JobMembershipBadgeDto | null;
  /**
   * Every estimate of this job, open ones first (draft, sent, viewed, approved), then declined,
   * expired and void ones with their status. A `draft` here means work that is not billable yet.
   */
  estimates: JobEstimateSummaryDto[];
  findings: FindingDto[];
  photos: AttachmentDto[];
}

export interface JobEventDto {
  id: string;
  type: JobEventType;
  at: string;
  note: string | null;
  staffUserId: string | null;
  staffName: string | null;
  latitude: number | null;
  longitude: number | null;
}

/** Another job that overlaps the proposed window for one of the technicians. */
export interface ScheduleConflictDto {
  technicianId: string;
  technicianName: string;
  jobId: string;
  jobNumber: number;
  displayNumber: string;
  summary: string;
  status: JobStatus;
  /** The other job's busy block: window start to max(window end, start + estimated minutes). */
  start: string;
  end: string;
}

export const SCHEDULE_WARNING_CODES = [
  'after_hours',
  'outside_emergency_dispatch',
  'in_the_past',
] as const;
export type ScheduleWarningCode = (typeof SCHEDULE_WARNING_CODES)[number];

/** Informational notes about a booking; they never block it. */
export interface ScheduleWarningDto {
  code: ScheduleWarningCode;
  message: string;
}

/** Result of creating or (re)scheduling a job. `conflicts` is non-empty only when booked with force. */
export interface ScheduleResultDto {
  job: JobDto;
  conflicts: ScheduleConflictDto[];
  warnings: ScheduleWarningDto[];
}

/**
 * Body of the 409 returned when a booking overlaps and `force` wasn't set.
 * `error.fields.technicianIds` carries one readable line per conflict.
 */
export interface ScheduleConflictErrorBody {
  error: {
    code: 'conflict';
    message: string;
    fields?: Record<string, string[]>;
    requestId?: string;
  };
  conflicts: ScheduleConflictDto[];
}

export interface ConflictCheckResultDto {
  conflicts: ScheduleConflictDto[];
  warnings: ScheduleWarningDto[];
}

export interface CompleteJobResultDto {
  job: JobDto;
  /** Invoice generated automatically, or null when nothing was billable. */
  invoiceId: string | null;
}

export interface CalendarTechnicianDto {
  id: string;
  name: string;
  color: string;
}

export interface CalendarDto {
  from: string;
  to: string;
  jobs: JobSummaryDto[];
  /** Active technicians (for per-technician columns). A technician only gets themself. */
  technicians: CalendarTechnicianDto[];
}

export interface MyJobsDto {
  date: string;
  jobs: JobSummaryDto[];
}

// ---------------------------------------------------------------------------
// Response DTOs (client app)
// ---------------------------------------------------------------------------

export interface PortalVisitDto {
  id: string;
  number: number;
  displayNumber: string;
  type: JobType;
  status: JobStatus;
  emergency: boolean;
  summary: string;
  window: JobWindowDto | null;
  technicians: { firstName: string }[];
  property: JobAddressDto;
  completedAt: string | null;
  canceledAt: string | null;
}

export const PORTAL_TIMELINE_EVENT_TYPES = [
  'en_route',
  'started',
  'completed',
  'canceled',
  // A canceled visit brought back by the office (the type only; the office's note stays internal).
  'reopened',
] as const satisfies readonly JobEventType[];

export interface PortalTimelineEventDto {
  type: (typeof PORTAL_TIMELINE_EVENT_TYPES)[number];
  at: string;
}

export interface PortalVisitFindingDto {
  id: string;
  equipment: { id: string; name: string | null; type: EquipmentType } | null;
  overall: FindingResult;
  checklist: ChecklistItemDto[];
  readings: Record<string, string | number>;
  notes: string | null;
  createdAt: string;
}

export interface PortalVisitPhotoDto {
  id: string;
  equipmentId: string | null;
  caption: string | null;
  width: number | null;
  height: number | null;
  createdAt: string;
  /** Path under the API prefix, e.g. "/portal/attachments/<id>/file". */
  url: string;
  thumbUrl: string;
}

export interface PortalVisitDetailDto extends PortalVisitDto {
  workSummary: string | null;
  timeline: PortalTimelineEventDto[];
  findings: PortalVisitFindingDto[];
  photos: PortalVisitPhotoDto[];
}
