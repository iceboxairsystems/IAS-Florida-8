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
  type County,
  type CustomerType,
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
import { idSchema, languageSchema } from './common';
import { optionalText, requiredText, stateSchema, zipSchema } from './customers';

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

export const portalPropertyCreateSchema = z.object({
  /** "Home", "Rental", "Office"... */
  label: optionalText(60),
  line1: requiredText(200),
  line2: optionalText(100),
  city: requiredText(100),
  state: stateSchema.default('FL'),
  zip: zipSchema,
  county: z.enum(COUNTIES).optional(),
});
export type PortalPropertyCreateInput = z.input<typeof portalPropertyCreateSchema>;

/** Most visit requests a customer can send per 24 hours. */
export const PORTAL_REQUESTS_PER_DAY = 10;

export const portalServiceRequestCreateSchema = z.object({
  kind: z.enum(SERVICE_REQUEST_KINDS),
  propertyId: idSchema,
  equipmentId: idSchema.nullable().optional(),
  description: requiredText(2000),
  /** Free text: "Weekday mornings", "Dec 3 after 2pm". */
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
  preferredTimes: string | null;
  property: PortalAddressDto | null;
  equipment: { id: string; type: EquipmentType; name: string | null } | null;
  /** The visit the office scheduled from this request. */
  jobId: string | null;
  /** Why the office declined it. */
  declineReason: string | null;
  createdAt: string;
  updatedAt: string;
}
