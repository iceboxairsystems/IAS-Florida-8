/**
 * Response mappers for the customers module. Every response goes through one
 * of these so internal notes, access notes and tokens never leak by accident.
 * `toPortal*` mappers are for the client app and never include internal fields.
 */
import {
  defaultBuildingShape,
  inferEquipmentSpot,
  model3dCondition,
  type CustomerType,
  type FindingResult,
  type PortalModel3dDto,
} from '@ias/shared';
import type {
  AddressSummaryDto,
  ContactDto,
  CustomerListItemDto,
  CustomerMembershipSummaryDto,
  DuplicateMatchDto,
  EquipmentAttachmentDto,
  EquipmentDto,
  EquipmentFindingDto,
  EquipmentQrDto,
  PortalAddressDto,
  PortalAttachmentDto,
  PortalEquipmentDto,
  PortalFindingDto,
  PortalMeDto,
  PortalPropertyDto,
  PortalUserAdminDto,
  PropertyDto,
} from '@ias/shared';
import { equipmentQrUrl, qrUrlOrNull } from '../../lib/qr';
import type {
  attachments,
  customerContacts,
  customers,
  equipment,
  findings,
  memberships,
  portalUsers,
  properties,
} from '../../db/schema';

export type CustomerRow = typeof customers.$inferSelect;
export type ContactRow = typeof customerContacts.$inferSelect;
export type PropertyRow = typeof properties.$inferSelect;
export type EquipmentRow = typeof equipment.$inferSelect;
export type PortalUserRow = typeof portalUsers.$inferSelect;
export type MembershipRow = typeof memberships.$inferSelect;
export type FindingRow = typeof findings.$inferSelect;
export type AttachmentRow = typeof attachments.$inferSelect;

export const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

// ---------------------------------------------------------------------------
// Staff (team app)
// ---------------------------------------------------------------------------

export function toAddressSummaryDto(p: PropertyRow): AddressSummaryDto {
  return {
    propertyId: p.id,
    label: p.label,
    line1: p.line1,
    line2: p.line2,
    city: p.city,
    state: p.state,
    zip: p.zip,
    county: p.county,
  };
}

export function toContactDto(c: ContactRow): ContactDto {
  return {
    id: c.id,
    customerId: c.customerId,
    name: c.name,
    role: c.role,
    phone: c.phone,
    email: c.email,
    language: c.language,
    canApprove: c.canApprove,
    isPrimary: c.isPrimary,
    smsConsent: c.smsConsent,
    smsConsentAt: iso(c.smsConsentAt),
    smsConsentSource: c.smsConsentSource,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export function toEquipmentDto(e: EquipmentRow): EquipmentDto {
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

/** A unit's sticker: its code, link and public label (no customer name or address). */
export function toEquipmentQrDto(e: EquipmentRow & { qrToken: string }): EquipmentQrDto {
  return {
    equipmentId: e.id,
    propertyId: e.propertyId,
    token: e.qrToken,
    url: equipmentQrUrl(e.qrToken),
    equipment: { type: e.type, name: e.name, brand: e.brand, model: e.model },
  };
}

export function toPropertyDto(p: PropertyRow, equipmentRows: EquipmentRow[] = []): PropertyDto {
  return {
    id: p.id,
    customerId: p.customerId,
    label: p.label,
    line1: p.line1,
    line2: p.line2,
    city: p.city,
    state: p.state,
    zip: p.zip,
    county: p.county,
    latitude: p.latitude,
    longitude: p.longitude,
    accessNotes: p.accessNotes,
    isBilling: p.isBilling,
    buildingShape: p.buildingShape,
    floors: p.floors,
    archivedAt: iso(p.archivedAt),
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    equipment: equipmentRows.map(toEquipmentDto),
  };
}

export function toPortalUserAdminDto(u: PortalUserRow): PortalUserAdminDto {
  return {
    id: u.id,
    customerId: u.customerId,
    contactId: u.contactId,
    status: u.status,
    name: u.name,
    phone: u.phone,
    email: u.email,
    language: u.language,
    smsConsent: u.smsConsent,
    smsConsentAt: iso(u.smsConsentAt),
    canApprove: u.canApprove,
    approvedAt: iso(u.approvedAt),
    lastLoginAt: iso(u.lastLoginAt),
    createdAt: u.createdAt.toISOString(),
  };
}

export function toCustomerListItemDto(
  c: CustomerRow,
  extra: {
    primaryAddress: PropertyRow | null;
    propertyCount: number;
    membership: Pick<MembershipRow, 'plan' | 'status'> | null;
  },
): CustomerListItemDto {
  return {
    id: c.id,
    type: c.type,
    status: c.status,
    displayName: c.displayName,
    companyName: c.companyName,
    phone: c.phone,
    email: c.email,
    language: c.language,
    smsConsent: c.smsConsent,
    primaryAddress: extra.primaryAddress ? toAddressSummaryDto(extra.primaryAddress) : null,
    propertyCount: extra.propertyCount,
    membership: extra.membership
      ? { plan: extra.membership.plan, status: extra.membership.status }
      : null,
    createdAt: c.createdAt.toISOString(),
  };
}

export function toMembershipSummaryDto(m: MembershipRow): CustomerMembershipSummaryDto {
  return {
    id: m.id,
    plan: m.plan,
    status: m.status,
    propertyId: m.propertyId,
    startedAt: iso(m.startedAt),
    currentPeriodEnd: iso(m.currentPeriodEnd),
    nextMaintenanceDue: m.nextMaintenanceDue,
    cancelAtPeriodEnd: m.cancelAtPeriodEnd,
  };
}

export function toDuplicateMatchDto(
  c: CustomerRow,
  matchedOn: ('phone' | 'email')[],
): DuplicateMatchDto {
  return {
    id: c.id,
    type: c.type,
    status: c.status,
    displayName: c.displayName,
    phone: c.phone,
    email: c.email,
    matchedOn,
  };
}

export function toFindingDto(f: FindingRow): EquipmentFindingDto {
  return {
    id: f.id,
    jobId: f.jobId,
    equipmentId: f.equipmentId,
    overall: f.overall,
    checklist: f.checklist,
    readings: f.readings,
    notes: f.notes,
    visibleToCustomer: f.visibleToCustomer,
    createdAt: f.createdAt.toISOString(),
  };
}

export function toEquipmentAttachmentDto(a: AttachmentRow): EquipmentAttachmentDto {
  return {
    id: a.id,
    ownerType: a.ownerType,
    ownerId: a.ownerId,
    jobId: a.jobId,
    equipmentId: a.equipmentId,
    contentType: a.contentType,
    byteSize: a.byteSize,
    width: a.width,
    height: a.height,
    caption: a.caption,
    visibleToCustomer: a.visibleToCustomer,
    createdAt: a.createdAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Client app (portal): never internal notes, access notes, equipment notes or costs
// ---------------------------------------------------------------------------

export function toPortalAddressDto(p: PropertyRow): PortalAddressDto {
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

export function toPortalEquipmentDto(e: EquipmentRow): PortalEquipmentDto {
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
  };
}

/**
 * The 3D drawing of a property (docs/model3d-kit/SPEC.md): shape, floors and
 * each active unit's name, location text, spot, floor and condition. Nothing
 * else: no costs, notes, serial numbers or addresses.
 */
export function toPortalModel3dDto(
  p: PropertyRow,
  customerType: CustomerType,
  equipmentRows: EquipmentRow[],
  latestResult: ReadonlyMap<string, FindingResult>,
): PortalModel3dDto {
  return {
    shape: p.buildingShape ?? defaultBuildingShape(customerType),
    floors: p.floors,
    units: equipmentRows
      .filter((e) => e.status === 'active')
      .map((e) => ({
        id: e.id,
        name: e.name,
        where: e.location,
        spot: e.spot ?? inferEquipmentSpot(e.type, e.location),
        floor: e.floor ?? 1,
        condition: model3dCondition(latestResult.get(e.id)),
      })),
  };
}

export function toPortalPropertyDto(
  p: PropertyRow,
  equipmentRows: EquipmentRow[],
  model3d: PortalModel3dDto,
): PortalPropertyDto {
  return {
    ...toPortalAddressDto(p),
    county: p.county,
    isBilling: p.isBilling,
    equipment: equipmentRows.map(toPortalEquipmentDto),
    model3d,
  };
}

export function toPortalFindingDto(f: FindingRow): PortalFindingDto {
  return {
    id: f.id,
    overall: f.overall,
    checklist: f.checklist.map((c) => ({
      item: c.item,
      result: c.result,
      ...(c.note ? { note: c.note } : {}),
    })),
    readings: f.readings,
    notes: f.notes,
    createdAt: f.createdAt.toISOString(),
  };
}

export function toPortalAttachmentDto(a: AttachmentRow): PortalAttachmentDto {
  return {
    id: a.id,
    jobId: a.jobId,
    contentType: a.contentType,
    caption: a.caption,
    width: a.width,
    height: a.height,
    createdAt: a.createdAt.toISOString(),
    filePath: `/portal/attachments/${a.id}/file`,
  };
}

export function toPortalMeDto(u: PortalUserRow, c: CustomerRow): PortalMeDto {
  return {
    user: {
      id: u.id,
      name: u.name,
      phone: u.phone,
      email: u.email,
      language: u.language,
      smsConsent: u.smsConsent,
      smsConsentAt: iso(u.smsConsentAt),
      canApprove: u.canApprove,
    },
    customer: {
      id: c.id,
      type: c.type,
      displayName: c.displayName,
      companyName: c.companyName,
      firstName: c.firstName,
      lastName: c.lastName,
      phone: c.phone,
      email: c.email,
      language: c.language,
    },
  };
}
