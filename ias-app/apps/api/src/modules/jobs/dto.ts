/**
 * Response mappers for the jobs module. Every response goes through one of
 * these; raw rows never leave the API. Portal mappers never include internal
 * notes, access notes, descriptions written for the technician, cancel
 * reasons or staff-only flags.
 */
import {
  formatJobNumber,
  type AttachmentDto,
  type FindingDto,
  type JobAddressDto,
  type JobCustomerDto,
  type JobDetailDto,
  type JobDto,
  type JobEquipmentDto,
  type JobEstimateSummaryDto,
  type JobEventDto,
  type JobMembershipBadgeDto,
  type JobPropertyDto,
  type JobSummaryDto,
  type JobTechnicianDto,
  type JobWindowDto,
  type PortalTimelineEventDto,
  type PortalVisitDetailDto,
  type PortalVisitDto,
  type PortalVisitFindingDto,
  type PortalVisitPhotoDto,
  type PricingMembership,
  type ScheduleConflictDto,
  type ScheduleResultDto,
  type ScheduleWarningDto,
  type CompleteJobResultDto,
  type CustomerType,
} from '@ias/shared';
import { qrUrlOrNull } from '../../lib/qr';
import type {
  attachments,
  customers,
  equipment,
  estimates,
  findings,
  jobEvents,
  jobs,
  properties,
} from '../../db/schema';

export type JobRow = typeof jobs.$inferSelect;
export type CustomerRow = typeof customers.$inferSelect;
export type PropertyRow = typeof properties.$inferSelect;
export type EquipmentRow = typeof equipment.$inferSelect;
export type FindingRow = typeof findings.$inferSelect;
export type AttachmentRow = typeof attachments.$inferSelect;
export type JobEventRow = typeof jobEvents.$inferSelect;
export type EstimateRow = typeof estimates.$inferSelect;

/** A technician assigned to a job, joined with their name and color. */
export interface TechnicianRow {
  jobId: string;
  staffUserId: string;
  isLead: boolean;
  assignedAt: Date;
  name: string;
  color: string;
}

export interface CustomerBrief {
  id: string;
  displayName: string;
  type: CustomerType;
  phone: string | null;
}

export type AddressRow = Pick<
  PropertyRow,
  'id' | 'label' | 'line1' | 'line2' | 'city' | 'state' | 'zip'
>;

/** Internal shape of a schedule conflict (dates as Date). */
export interface ScheduleConflict {
  technicianId: string;
  technicianName: string;
  jobId: string;
  jobNumber: number;
  summary: string;
  status: JobRow['status'];
  start: Date;
  end: Date;
}

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

export function toJobWindow(
  job: Pick<JobRow, 'scheduledStart' | 'scheduledEnd'>,
): JobWindowDto | null {
  if (!job.scheduledStart || !job.scheduledEnd) return null;
  return { start: job.scheduledStart.toISOString(), end: job.scheduledEnd.toISOString() };
}

export function toJobTechnicianDto(t: TechnicianRow): JobTechnicianDto {
  return {
    id: t.staffUserId,
    name: t.name,
    firstName: firstName(t.name),
    color: t.color,
    isLead: t.isLead,
  };
}

export function toJobDto(job: JobRow, technicians: TechnicianRow[]): JobDto {
  return {
    id: job.id,
    number: job.number,
    displayNumber: formatJobNumber(job.number),
    customerId: job.customerId,
    propertyId: job.propertyId,
    serviceRequestId: job.serviceRequestId,
    membershipId: job.membershipId,
    type: job.type,
    status: job.status,
    summary: job.summary,
    description: job.description,
    internalNotes: job.internalNotes,
    window: toJobWindow(job),
    estimatedMinutes: job.estimatedMinutes,
    diagnosticVisit: job.diagnosticVisit,
    emergency: job.emergency,
    afterHours: job.afterHours,
    afterHoursOverridden: job.afterHoursOverridden,
    enRouteAt: iso(job.enRouteAt),
    startedAt: iso(job.startedAt),
    pausedAt: iso(job.pausedAt),
    completedAt: iso(job.completedAt),
    canceledAt: iso(job.canceledAt),
    cancelReason: job.cancelReason,
    workSummary: job.workSummary,
    technicians: technicians.map(toJobTechnicianDto),
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

export function toJobAddressDto(p: AddressRow): JobAddressDto {
  return {
    id: p.id,
    label: p.label,
    line1: p.line1,
    line2: p.line2,
    city: p.city,
    state: p.state,
    zip: p.zip,
  };
}

export function toJobSummaryDto(
  job: JobRow,
  customer: CustomerBrief,
  property: AddressRow,
  technicians: TechnicianRow[],
): JobSummaryDto {
  return {
    id: job.id,
    number: job.number,
    displayNumber: formatJobNumber(job.number),
    type: job.type,
    status: job.status,
    summary: job.summary,
    emergency: job.emergency,
    window: toJobWindow(job),
    estimatedMinutes: job.estimatedMinutes,
    paused: job.pausedAt !== null,
    customer: {
      id: customer.id,
      displayName: customer.displayName,
      type: customer.type,
      phone: customer.phone,
    },
    property: toJobAddressDto(property),
    technicians: technicians.map(toJobTechnicianDto),
    createdAt: job.createdAt.toISOString(),
    completedAt: iso(job.completedAt),
  };
}

export function toJobCustomerDto(c: CustomerRow): JobCustomerDto {
  return {
    id: c.id,
    displayName: c.displayName,
    type: c.type,
    phone: c.phone,
    email: c.email,
    language: c.language,
  };
}

export function toJobPropertyDto(p: PropertyRow): JobPropertyDto {
  return {
    ...toJobAddressDto(p),
    county: p.county,
    latitude: p.latitude,
    longitude: p.longitude,
    accessNotes: p.accessNotes,
  };
}

export function toJobEquipmentDto(e: EquipmentRow): JobEquipmentDto {
  return {
    id: e.id,
    propertyId: e.propertyId,
    type: e.type,
    status: e.status,
    name: e.name,
    brand: e.brand,
    model: e.model,
    serial: e.serial,
    tonnage: e.tonnage,
    seer: e.seer,
    refrigerant: e.refrigerant,
    filterSize: e.filterSize,
    installDate: e.installDate,
    warrantyExpires: e.warrantyExpires,
    location: e.location,
    spot: e.spot,
    floor: e.floor,
    notes: e.notes,
    qrToken: e.qrToken,
    qrUrl: qrUrlOrNull(e.qrToken),
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

export function toMembershipBadgeDto(m: PricingMembership | null): JobMembershipBadgeDto | null {
  return m ? { plan: m.plan, status: m.status, startedAt: m.startedAt.toISOString() } : null;
}

export function toJobEstimateSummaryDto(
  e: Pick<EstimateRow, 'id' | 'number' | 'title' | 'status' | 'sentAt' | 'signedAt' | 'createdAt'>,
): JobEstimateSummaryDto {
  return {
    id: e.id,
    number: e.number,
    displayNumber: `E-${e.number}`,
    title: e.title,
    status: e.status,
    sentAt: iso(e.sentAt),
    signedAt: iso(e.signedAt),
    createdAt: e.createdAt.toISOString(),
  };
}

const checklistOf = (f: FindingRow) =>
  f.checklist.map((c) => ({ item: c.item, result: c.result, ...(c.note ? { note: c.note } : {}) }));

export function toFindingDto(f: FindingRow): FindingDto {
  return {
    id: f.id,
    jobId: f.jobId,
    equipmentId: f.equipmentId,
    overall: f.overall,
    checklist: checklistOf(f),
    readings: f.readings,
    notes: f.notes,
    visibleToCustomer: f.visibleToCustomer,
    createdById: f.createdById,
    createdAt: f.createdAt.toISOString(),
    updatedAt: f.updatedAt.toISOString(),
  };
}

export function toAttachmentDto(a: AttachmentRow): AttachmentDto {
  const url = `/team/attachments/${a.id}/file`;
  return {
    id: a.id,
    jobId: a.jobId,
    equipmentId: a.equipmentId,
    findingId: a.ownerType === 'finding' ? a.ownerId : null,
    caption: a.caption,
    visibleToCustomer: a.visibleToCustomer,
    contentType: a.contentType,
    byteSize: a.byteSize,
    width: a.width,
    height: a.height,
    uploadedByStaffId: a.uploadedByStaffId,
    createdAt: a.createdAt.toISOString(),
    url,
    thumbUrl: a.thumbStorageKey ? `${url}?size=thumb` : url,
  };
}

export function toJobDetailDto(input: {
  job: JobRow;
  technicians: TechnicianRow[];
  customer: CustomerRow;
  property: PropertyRow;
  equipment: EquipmentRow[];
  membership: PricingMembership | null;
  estimates: Parameters<typeof toJobEstimateSummaryDto>[0][];
  findings: FindingRow[];
  photos: AttachmentRow[];
}): JobDetailDto {
  return {
    ...toJobDto(input.job, input.technicians),
    customer: toJobCustomerDto(input.customer),
    property: toJobPropertyDto(input.property),
    equipment: input.equipment.map(toJobEquipmentDto),
    membership: toMembershipBadgeDto(input.membership),
    estimates: input.estimates.map(toJobEstimateSummaryDto),
    findings: input.findings.map(toFindingDto),
    photos: input.photos.map(toAttachmentDto),
  };
}

export function toJobEventDto(e: JobEventRow, staffName: string | null): JobEventDto {
  return {
    id: e.id,
    type: e.type,
    at: e.at.toISOString(),
    note: e.note,
    staffUserId: e.staffUserId,
    staffName,
    latitude: e.latitude,
    longitude: e.longitude,
  };
}

export function toConflictDto(c: ScheduleConflict): ScheduleConflictDto {
  return {
    technicianId: c.technicianId,
    technicianName: c.technicianName,
    jobId: c.jobId,
    jobNumber: c.jobNumber,
    displayNumber: formatJobNumber(c.jobNumber),
    summary: c.summary,
    status: c.status,
    start: c.start.toISOString(),
    end: c.end.toISOString(),
  };
}

export function toScheduleResultDto(result: {
  job: JobRow;
  technicians: TechnicianRow[];
  conflicts: ScheduleConflict[];
  warnings: ScheduleWarningDto[];
}): ScheduleResultDto {
  return {
    job: toJobDto(result.job, result.technicians),
    conflicts: result.conflicts.map(toConflictDto),
    warnings: result.warnings.map((w) => ({ code: w.code, message: w.message })),
  };
}

export function toCompleteJobResultDto(result: {
  job: JobRow;
  technicians: TechnicianRow[];
  invoiceId: string | null;
}): CompleteJobResultDto {
  return { job: toJobDto(result.job, result.technicians), invoiceId: result.invoiceId };
}

// ---------------------------------------------------------------------------
// Client app (portal)
// ---------------------------------------------------------------------------

export function toPortalVisitDto(
  job: JobRow,
  property: AddressRow,
  technicians: TechnicianRow[],
): PortalVisitDto {
  return {
    id: job.id,
    number: job.number,
    displayNumber: formatJobNumber(job.number),
    type: job.type,
    status: job.status,
    emergency: job.emergency,
    summary: job.summary,
    window: toJobWindow(job),
    technicians: technicians.map((t) => ({ firstName: firstName(t.name) })),
    property: toJobAddressDto(property),
    completedAt: iso(job.completedAt),
    canceledAt: iso(job.canceledAt),
  };
}

export function toPortalVisitFindingDto(
  f: FindingRow,
  equipmentRow: Pick<EquipmentRow, 'id' | 'name' | 'type'> | null,
): PortalVisitFindingDto {
  return {
    id: f.id,
    equipment: equipmentRow
      ? { id: equipmentRow.id, name: equipmentRow.name, type: equipmentRow.type }
      : null,
    overall: f.overall,
    checklist: checklistOf(f),
    readings: f.readings,
    notes: f.notes,
    createdAt: f.createdAt.toISOString(),
  };
}

export function toPortalVisitPhotoDto(a: AttachmentRow): PortalVisitPhotoDto {
  const url = `/portal/attachments/${a.id}/file`;
  return {
    id: a.id,
    equipmentId: a.equipmentId,
    caption: a.caption,
    width: a.width,
    height: a.height,
    createdAt: a.createdAt.toISOString(),
    url,
    thumbUrl: a.thumbStorageKey ? `${url}?size=thumb` : url,
  };
}

export function toPortalVisitDetailDto(input: {
  job: JobRow;
  property: AddressRow;
  technicians: TechnicianRow[];
  timeline: PortalTimelineEventDto[];
  findings: { finding: FindingRow; equipment: Pick<EquipmentRow, 'id' | 'name' | 'type'> | null }[];
  photos: AttachmentRow[];
}): PortalVisitDetailDto {
  return {
    ...toPortalVisitDto(input.job, input.property, input.technicians),
    workSummary: input.job.workSummary,
    timeline: input.timeline,
    findings: input.findings.map((f) => toPortalVisitFindingDto(f.finding, f.equipment)),
    photos: input.photos.map(toPortalVisitPhotoDto),
  };
}
