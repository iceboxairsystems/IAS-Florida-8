/** Helpers for the membership card and its alerts, as the customer sees them. */
import type { MembershipDto } from '@ias/shared';
import { zonedParts, type DateLike } from '@ias/ui';

type VisitLike = Pick<MembershipDto, 'visitsPerYear'> & { visits: { completedAt: string | null }[] };

/**
 * "Tune-ups this year": visits completed in the current calendar year (Miami
 * time) out of the plan's visits per year. Visits scheduled for later, this
 * year or next, never count as used, and an extra visit shows as 3/3, not 3/2.
 */
export function membershipVisitStats(membership: VisitLike, now: DateLike = new Date()): { used: number; total: number } {
  const year = zonedParts(now).year;
  const used = membership.visits.filter((v) => v.completedAt && zonedParts(v.completedAt).year === year).length;
  return { used, total: Math.max(membership.visitsPerYear, used) };
}

/**
 * A Deep Freeze membership that will be charged but has nothing to charge:
 * the next charge would fail and the benefits with it. Glacier is billed by the
 * office, and a membership that is ending or already in trouble has its own notice.
 */
export function membershipMissingPayment(
  m: Pick<MembershipDto, 'plan' | 'status' | 'paymentMethod' | 'cancelAtPeriodEnd'>,
): boolean {
  return m.plan === 'deep_freeze' && !m.paymentMethod && !m.cancelAtPeriodEnd && (m.status === 'active' || m.status === 'pending');
}

/** The card's price interval. Glacier agreements bill monthly, quarterly or yearly. */
export function membershipInterval(m: Pick<MembershipDto, 'billingInterval'>): 'month' | 'quarter' | 'year' {
  return m.billingInterval === 'quarter' || m.billingInterval === 'year' ? m.billingInterval : 'month';
}

/** When the next charge runs: the first charge while pending, then the end of each paid period. */
export function membershipChargeDate(m: Pick<MembershipDto, 'status' | 'firstChargeAt' | 'currentPeriodEnd'>): string | null {
  return m.status === 'pending' ? m.firstChargeAt : m.currentPeriodEnd;
}
