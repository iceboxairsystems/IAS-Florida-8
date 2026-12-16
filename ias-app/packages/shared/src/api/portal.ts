/**
 * API contract: client app (/api/v1/portal) for the signed-in customer:
 * profile, home summary, properties and equipment, and visit requests.
 *
 * The server always scopes these routes to the signed-in customer. Nothing
 * here carries internal notes, access notes or costs.
 */
import { z } from 'zod';
import {
  COUNTIES,
  SERVICE_REQUEST_KINDS,
  type BuildingShape,
  type County,
  type CustomerType,
  type EquipmentSpot,
  type EquipmentStatus,
  type EquipmentType,
  type FindingResult,
  type JobStatus,
  type JobType,
  type Language,
  type MembershipPlan,
  type MembershipStatus,
  type ServiceRequestKind,
  type ServiceRequestStatus,
} from '../enums';
import type { PortalWho } from './auth';
import type { Model3dCondition } from '../model3d';
import { PREFERRED_TIME_SLOTS, PREFERRED_TIMES_NOTE_MAX, type PreferredTimeSlot } from '../requests';
import { idSchema, languageSchema } from './common';
import { buildingShapeSchema, floorsSchema, optionalText, requiredText, stateSchema, zipSchema } from './customers';

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export const portalMeUpdateSchema = z
  .object({
    name: requiredText(120).optional(),
    language: languageSchema.optional(),
    /** Text-message consent; recorded with the time and source "client_app". */
    smsConsent: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to update');
export type PortalMeUpdateInput = z.input<typeof portalMeUpdateSchema>;

/**
 * PATCH /portal/me for an account still waiting for approval: only `language`
 * may change (anything else answers 403 until the office approves). The
 * answer is this, not a PortalMeDto, because there is no customer yet.
 */
export interface PendingProfileDto {
  pending: true;
  who: PortalWho;
  next: 'awaiting_approval';
}
export type PortalMeUpdateResponse = PortalMeDto | PendingProfileDto;

export const portalPropertyCreateSchema = z.object({
  /** "Home", "Rental", "Office"... */
  label: optionalText(60),
  line1: requiredText(200),
  line2: optionalText(100),
  city: requiredText(100),
  state: stateSchema.default('FL'),
  zip: zipSchema,
  county: z.enum(COUNTIES).optional(),
  /** Kind of building for the 3D drawing (optional: house or office by account type). */
  buildingShape: buildingShapeSchema.optional(),
  floors: floorsSchema.default(1),
});
export type PortalPropertyCreateInput = z.input<typeof portalPropertyCreateSchema>;

/** Most visit requests a customer can send per 24 hours. */
export const PORTAL_REQUESTS_PER_DAY = 10;

export const portalServiceRequestCreateSchema = z.object({
  kind: z.enum(SERVICE_REQUEST_KINDS),
  propertyId: idSchema,
  equipmentId: idSchema.nullable().optional(),
  description: requiredText(2000),
  /** Stable choices ("asap", "weekdayMorning"...), translated when shown; see `PREFERRED_TIME_SLOT_LABELS`. */
  preferredTimeSlots: z.array(z.enum(PREFERRED_TIME_SLOTS)).max(PREFERRED_TIME_SLOTS.length).optional(),
  /** The person's own words about timing ("Dec 3 after 2pm"). */
  preferredTimesNote: optionalText(PREFERRED_TIMES_NOTE_MAX),
  /** Older client apps: one free text. Stored as the note; prefer the two fields above. */
  preferredTimes: optionalText(500),
});
export type PortalServiceRequestCreateInput = z.input<typeof portalServiceRequestCreateSchema>;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export interface PortalMeDto {
  user: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    language: Language;
    smsConsent: boolean;
    smsConsentAt: string | null;
    /** May approve and sign estimates for this customer. */
    canApprove: boolean;
  };
  customer: {
    id: string;
    type: CustomerType;
    displayName: string;
    companyName: string | null;
    firstName: string | null;
    lastName: string | null;
    phone: string | null;
    email: string | null;
    language: Language;
  };
}

export interface PortalAddressDto {
  id: string;
  label: string | null;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  zip: string;
}

export interface PortalVisitSummaryDto {
  jobId: string;
  number: number;
  type: JobType;
  status: JobStatus;
  summary: string;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  property: PortalAddressDto;
}

export interface PortalHomeDto {
  propertiesCount: number;
  nextVisit: PortalVisitSummaryDto | null;
  openEstimatesCount: number;
  unpaidInvoices: { count: number; totalCents: number };
  openRequestsCount: number;
  membership: {
    plan: MembershipPlan;
    status: MembershipStatus;
    nextMaintenanceDue: string | null;
  } | null;
}

export interface PortalEquipmentDto {
  id: string;
  propertyId: string;
  type: EquipmentType;
  status: EquipmentStatus;
  name: string | null;
  brand: string | null;
  model: string | null;
  serial: string | null;
  tonnage: number | null;
  seer: number | null;
  refrigerant: string | null;
  filterSize: string | null;
  installDate: string | null;
  warrantyExpires: string | null;
  location: string | null;
}

export interface PortalPropertyDto extends PortalAddressDto {
  county: County;
  isBilling: boolean;
  equipment: PortalEquipmentDto[];
  /** The drawing of this place (docs/model3d-kit/SPEC.md). */
  model3d: PortalModel3dDto;
}

/**
 * Data of the 3D drawing of a property: only these fields, never costs, notes,
 * serial numbers or addresses. The app adds each unit's label (in the
 * customer's language) and link.
 */
export interface PortalModel3dDto {
  shape: BuildingShape;
  floors: number;
  /** Active units only. */
  units: PortalModel3dUnitDto[];
}

export interface PortalModel3dUnitDto {
  id: string;
  /** The unit's friendly name; null when it has none (the app shows its type). */
  name: string | null;
  /** Free-text location, e.g. "Side yard". */
  where: string | null;
  spot: EquipmentSpot;
  floor: number;
  /** From the newest finding the technician shared: good, watch, repair, or "" (not checked yet). */
  condition: Model3dCondition;
}

export interface PortalFindingDto {
  id: string;
  overall: FindingResult;
  checklist: { item: string; result: FindingResult; note?: string }[];
  readings: Record<string, string | number>;
  notes: string | null;
  createdAt: string;
}

export interface PortalAttachmentDto {
  id: string;
  jobId: string | null;
  contentType: string;
  caption: string | null;
  width: number | null;
  height: number | null;
  createdAt: string;
  /** Path under /api/v1 to download the file, e.g. /portal/attachments/<id>/file. */
  filePath: string;
}

export interface PortalEquipmentVisitDto {
  jobId: string;
  number: number;
  type: JobType;
  completedAt: string | null;
  /** What the technician wrote when finishing. */
  workSummary: string | null;
  findings: PortalFindingDto[];
  attachmentIds: string[];
}

export interface PortalEquipmentDetailDto {
  equipment: PortalEquipmentDto;
  property: PortalAddressDto;
  /** Completed visits, newest first. */
  visits: PortalEquipmentVisitDto[];
  attachments: PortalAttachmentDto[];
  /** The unit's QR sticker code and link (to reprint it), null until staff print one. */
  qrToken: string | null;
  qrUrl: string | null;
}

export interface PortalServiceRequestDto {
  id: string;
  kind: ServiceRequestKind;
  status: ServiceRequestStatus;
  description: string;
  /** As stored; show `preferredTimeSlots` (translated) and `preferredTimesNote` instead. */
  preferredTimes: string | null;
  preferredTimeSlots: PreferredTimeSlot[];
  preferredTimesNote: string | null;
  property: PortalAddressDto | null;
  equipment: { id: string; type: EquipmentType; name: string | null } | null;
  /** The visit the office scheduled from this request. */
  jobId: string | null;
  /** Why the office declined it. */
  declineReason: string | null;
  createdAt: string;
  updatedAt: string;
}
