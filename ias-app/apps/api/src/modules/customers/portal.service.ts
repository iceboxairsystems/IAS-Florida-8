/**
 * Client app: the signed-in person's profile and home summary.
 * Every function takes the customer id from the session (portalOf), never from the client.
 */
import { and, asc, desc, eq, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { Language, PendingProfileDto, PortalHomeDto, PortalMeDto, portalMeUpdateSchema } from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import {
  customerContacts,
  customers,
  estimates,
  invoices,
  jobs,
  memberships,
  portalUsers,
  properties,
  serviceRequests,
} from '../../db/schema';
import { audit } from '../../lib/audit';
import { badRequest, notFound } from '../../lib/errors';
import { toPortalWho } from '../auth/dto';
import { iso, toPortalAddressDto, toPortalMeDto, type PortalUserRow } from './dto';
import { runAll } from './run-all';
import { auditSmsConsent, getCustomerRow } from './service';

async function getMeRows(db: DbOrTx, portalUserId: string, customerId: string) {
  const [user] = await db
    .select()
    .from(portalUsers)
    .where(
      and(
        eq(portalUsers.id, portalUserId),
        eq(portalUsers.customerId, customerId),
        isNull(portalUsers.deletedAt),
      ),
    )
    .limit(1);
  if (!user) throw notFound('Account');
  const customer = await getCustomerRow(db, customerId);
  return { user, customer };
}

export async function getPortalMe(
  db: DbOrTx,
  portalUserId: string,
  customerId: string,
): Promise<PortalMeDto> {
  const { user, customer } = await getMeRows(db, portalUserId, customerId);
  return toPortalMeDto(user, customer);
}

/**
 * Updates the person's name, language and text-message consent. Consent
 * belongs to the phone number, so the same decision is applied to the
 * customer record and contacts that use this person's number.
 */
export async function updatePortalMe(
  tx: DbOrTx,
  request: FastifyRequest | null,
  portalUserId: string,
  customerId: string,
  input: z.output<typeof portalMeUpdateSchema>,
): Promise<PortalMeDto> {
  const { user } = await getMeRows(tx, portalUserId, customerId);
  const now = new Date();
  const consentChanged = input.smsConsent !== undefined && input.smsConsent !== user.smsConsent;
  if (consentChanged && input.smsConsent && !user.phone) {
    throw badRequest('Some fields are not valid', {
      smsConsent: ['Add a phone number to receive text messages'],
    });
  }
  const [updated] = await tx
    .update(portalUsers)
    .set({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.language !== undefined ? { language: input.language } : {}),
      ...(consentChanged
        ? { smsConsent: input.smsConsent!, smsConsentAt: now, smsConsentSource: 'client_app' }
        : {}),
    })
    .where(eq(portalUsers.id, portalUserId))
    .returning();

  if (consentChanged) {
    const consent = input.smsConsent!;
    await auditSmsConsent(tx, request, {
      subject: 'portal_user',
      subjectId: portalUserId,
      customerId,
      consent,
      source: 'client_app',
      at: now,
      phone: user.phone,
    });
    await mirrorConsentToCustomer(tx, request, user, customerId, consent, now);
  }
  if (input.name !== undefined || input.language !== undefined) {
    await audit(tx, request, {
      action: 'portal_user.profile_updated',
      entityType: 'portal_user',
      entityId: portalUserId,
      metadata: { customerId, fields: Object.keys(input).filter((k) => k !== 'smsConsent') },
    });
  }
  const customer = await getCustomerRow(tx, customerId);
  return toPortalMeDto(updated as PortalUserRow, customer);
}

/** A sign-up still waiting for approval picks the language of the app and of the messages it gets. */
export async function updatePendingLanguage(
  tx: DbOrTx,
  request: FastifyRequest | null,
  portalUserId: string,
  language: Language,
): Promise<PendingProfileDto> {
  const [updated] = await tx
    .update(portalUsers)
    .set({ language })
    .where(and(eq(portalUsers.id, portalUserId), isNull(portalUsers.deletedAt)))
    .returning();
  if (!updated) throw notFound('Account');
  await audit(tx, request, {
    action: 'portal_user.profile_updated',
    entityType: 'portal_user',
    entityId: portalUserId,
    metadata: { customerId: null, fields: ['language'] },
  });
  return { pending: true, who: toPortalWho(updated), next: 'awaiting_approval' };
}

async function mirrorConsentToCustomer(
  tx: DbOrTx,
  request: FastifyRequest | null,
  user: PortalUserRow,
  customerId: string,
  consent: boolean,
  now: Date,
): Promise<void> {
  if (!user.phone) return;
  const set = { smsConsent: consent, smsConsentAt: now, smsConsentSource: 'client_app' };
  const changedCustomers = await tx
    .update(customers)
    .set(set)
    .where(
      and(
        eq(customers.id, customerId),
        eq(customers.phone, user.phone),
        ne(customers.smsConsent, consent),
      ),
    )
    .returning({ id: customers.id });
  for (const c of changedCustomers) {
    await auditSmsConsent(tx, request, {
      subject: 'customer',
      subjectId: c.id,
      customerId,
      consent,
      source: 'client_app',
      at: now,
      phone: user.phone,
      reason: 'same_phone_as_app_user',
    });
  }
  const changedContacts = await tx
    .update(customerContacts)
    .set(set)
    .where(
      and(
        eq(customerContacts.customerId, customerId),
        eq(customerContacts.phone, user.phone),
        ne(customerContacts.smsConsent, consent),
      ),
    )
    .returning({ id: customerContacts.id });
  for (const c of changedContacts) {
    await auditSmsConsent(tx, request, {
      subject: 'customer_contact',
      subjectId: c.id,
      customerId,
      consent,
      source: 'client_app',
      at: now,
      phone: user.phone,
      reason: 'same_phone_as_app_user',
    });
  }
}

/** Visits still ahead (or happening now); stale "scheduled" jobs older than a day are ignored. */
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

export async function getPortalHome(
  db: DbOrTx,
  customerId: string,
  now: Date = new Date(),
): Promise<PortalHomeDto> {
  const active = inArray(jobs.status, ['en_route', 'in_progress']);
  const count = sql<number>`count(*)::int`;
  const [propertyCount, nextVisitRows, openEstimates, unpaid, openRequests, membershipRows] =
    await runAll(
      db,
      () =>
        db
          .select({ n: count })
          .from(properties)
          .where(and(eq(properties.customerId, customerId), isNull(properties.archivedAt))),
      () =>
        db
          .select({ job: jobs, property: properties })
          .from(jobs)
          .innerJoin(properties, eq(properties.id, jobs.propertyId))
          .where(
            and(
              eq(jobs.customerId, customerId),
              or(
                active,
                and(
                  eq(jobs.status, 'scheduled'),
                  gt(jobs.scheduledStart, new Date(now.getTime() - STALE_AFTER_MS)),
                ),
              ),
            ),
          )
          .orderBy(desc(sql`(${active})`), asc(jobs.scheduledStart))
          .limit(1),
      () =>
        db
          .select({ n: count })
          .from(estimates)
          .where(
            and(
              eq(estimates.customerId, customerId),
              inArray(estimates.status, ['sent', 'viewed']),
              or(isNull(estimates.validUntil), gt(estimates.validUntil, now)),
            ),
          ),
      () =>
        db
          .select({
            n: count,
            total: sql<number>`coalesce(sum(${invoices.totalCents} - ${invoices.amountPaidCents}), 0)::int`,
          })
          .from(invoices)
          .where(
            and(
              eq(invoices.customerId, customerId),
              inArray(invoices.status, ['open', 'partially_paid']),
            ),
          ),
      () =>
        db
          .select({ n: count })
          .from(serviceRequests)
          .where(
            and(eq(serviceRequests.customerId, customerId), eq(serviceRequests.status, 'new')),
          ),
      () =>
        db
          .select()
          .from(memberships)
          .where(
            and(
              eq(memberships.customerId, customerId),
              inArray(memberships.status, ['active', 'past_due', 'paused', 'pending']),
            ),
          )
          .orderBy(desc(memberships.createdAt))
          .limit(1),
    );
  const next = nextVisitRows[0];
  const membership = membershipRows[0];
  return {
    propertiesCount: propertyCount[0]?.n ?? 0,
    nextVisit: next
      ? {
          jobId: next.job.id,
          number: next.job.number,
          type: next.job.type,
          status: next.job.status,
          summary: next.job.summary,
          scheduledStart: iso(next.job.scheduledStart),
          scheduledEnd: iso(next.job.scheduledEnd),
          property: toPortalAddressDto(next.property),
        }
      : null,
    openEstimatesCount: openEstimates[0]?.n ?? 0,
    unpaidInvoices: { count: unpaid[0]?.n ?? 0, totalCents: unpaid[0]?.total ?? 0 },
    openRequestsCount: openRequests[0]?.n ?? 0,
    membership: membership
      ? {
          plan: membership.plan,
          status: membership.status,
          nextMaintenanceDue: membership.nextMaintenanceDue,
        }
      : null,
  };
}
