/**
 * Response mappers for memberships. Portal responses never include the
 * agreement notes, cancel reasons typed by staff, or Stripe ids.
 */
import type {
  MaintenanceDueDto,
  MembershipDto,
  MembershipPropertyDto,
  MembershipVisitDto,
  TeamMembershipDto,
} from '@ias/shared';
import type {
  memberships,
  membershipVisits,
  properties,
  savedPaymentMethods,
} from '../../db/schema';

export type MembershipRow = typeof memberships.$inferSelect;
type VisitRow = typeof membershipVisits.$inferSelect;
type PropertyRow = typeof properties.$inferSelect;
type SavedMethodRow = typeof savedPaymentMethods.$inferSelect;

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

export interface MembershipView {
  row: MembershipRow;
  property: PropertyRow | null;
  paymentMethod: SavedMethodRow | null;
  visits: VisitRow[];
  benefitsActive: boolean;
}

export function toPropertyDto(p: PropertyRow | null): MembershipPropertyDto | null {
  if (!p) return null;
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

export function toVisitDto(v: VisitRow): MembershipVisitDto {
  return { id: v.id, dueDate: v.dueDate, completedAt: iso(v.completedAt), jobId: v.jobId };
}

export function toMembershipDto(view: MembershipView): MembershipDto {
  const { row, paymentMethod } = view;
  return {
    id: row.id,
    plan: row.plan,
    status: row.status,
    benefitsActive: view.benefitsActive,
    property: toPropertyDto(view.property),
    priceCents: row.priceCents,
    billingInterval: row.billingInterval,
    visitsPerYear: row.visitsPerYear,
    startedAt: iso(row.startedAt),
    firstChargeAt: iso(row.firstChargeAt),
    currentPeriodEnd: iso(row.currentPeriodEnd),
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    canceledAt: iso(row.canceledAt),
    pastDueSince: iso(row.pastDueSince),
    nextMaintenanceDue: row.nextMaintenanceDue,
    lastMaintenanceAt: iso(row.lastMaintenanceAt),
    paymentMethod:
      paymentMethod && !paymentMethod.detachedAt
        ? {
            id: paymentMethod.id,
            type: paymentMethod.type,
            brand: paymentMethod.brand ?? paymentMethod.bankName,
            last4: paymentMethod.last4,
          }
        : null,
    visits: view.visits.map(toVisitDto),
    createdAt: row.createdAt.toISOString(),
  };
}

export function toTeamMembershipDto(view: MembershipView, customerName: string): TeamMembershipDto {
  const { row } = view;
  return {
    ...toMembershipDto(view),
    customerId: row.customerId,
    customerName,
    agreementNotes: row.agreementNotes,
    cancelReason: row.cancelReason,
    cancelRequestedAt: iso(row.cancelRequestedAt),
    termsVersion: row.termsVersion,
    termsAcceptedAt: iso(row.termsAcceptedAt),
    stripeSubscriptionId: row.stripeSubscriptionId,
    createdById: row.createdById,
  };
}

export function toMaintenanceDueDto(input: {
  visit: VisitRow;
  membership: MembershipRow;
  customerName: string;
  property: PropertyRow | null;
  today: string;
}): MaintenanceDueDto {
  return {
    visitId: input.visit.id,
    dueDate: input.visit.dueDate,
    overdue: input.visit.dueDate < input.today,
    membershipId: input.membership.id,
    plan: input.membership.plan,
    customerId: input.membership.customerId,
    customerName: input.customerName,
    property: toPropertyDto(input.property),
  };
}
