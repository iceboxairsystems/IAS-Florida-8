/**
 * Response mappers for service requests. The portal mapper never includes
 * who handled the request or anything about other customers.
 */
import { parsePreferredTimes, type PortalServiceRequestDto, type ServiceRequestDto } from '@ias/shared';
import type {
  customers,
  equipment,
  portalUsers,
  properties,
  serviceRequests,
} from '../../db/schema';
import { iso, toAddressSummaryDto, toPortalAddressDto } from '../customers/dto';

export type ServiceRequestRow = typeof serviceRequests.$inferSelect;

export interface ServiceRequestJoined {
  request: ServiceRequestRow;
  customer: typeof customers.$inferSelect;
  property: typeof properties.$inferSelect | null;
  equipment: typeof equipment.$inferSelect | null;
  portalUser: typeof portalUsers.$inferSelect | null;
}

/** Slots and note decoded from the stored text (legacy free text becomes the note). */
function preferredTimeFields(stored: string | null) {
  const { slots, note } = parsePreferredTimes(stored);
  return { preferredTimeSlots: slots, preferredTimesNote: note };
}

export function toServiceRequestDto(row: ServiceRequestJoined): ServiceRequestDto {
  const { request: r, customer: c, property: p, equipment: e, portalUser: u } = row;
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    description: r.description,
    preferredTimes: r.preferredTimes,
    ...preferredTimeFields(r.preferredTimes),
    customer: {
      id: c.id,
      type: c.type,
      displayName: c.displayName,
      phone: c.phone,
      email: c.email,
      language: c.language,
    },
    property: p ? toAddressSummaryDto(p) : null,
    equipment: e ? { id: e.id, type: e.type, name: e.name, brand: e.brand, model: e.model } : null,
    portalUser: u ? { id: u.id, name: u.name, phone: u.phone } : null,
    jobId: r.jobId,
    handledById: r.handledById,
    handledAt: iso(r.handledAt),
    declineReason: r.declineReason,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function toPortalServiceRequestDto(
  row: Pick<ServiceRequestJoined, 'request' | 'property' | 'equipment'>,
): PortalServiceRequestDto {
  const { request: r, property: p, equipment: e } = row;
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    description: r.description,
    preferredTimes: r.preferredTimes,
    ...preferredTimeFields(r.preferredTimes),
    property: p ? toPortalAddressDto(p) : null,
    equipment: e ? { id: e.id, type: e.type, name: e.name } : null,
    jobId: r.jobId,
    declineReason: r.declineReason,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}
