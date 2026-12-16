/**
 * Customers: customers, contacts, SMS consent, portal users and registrations.
 * Every function takes `DbOrTx` so it can run inside the caller's transaction.
 *
 * Cross-module API (other modules may import these):
 * - getCustomerRow(db, id)            customer row or 404
 * - customerExists(db, id)
 * - revokePortalSessions(db, portalUserId)
 * - recordSmsConsent(...)             consent change + audit entry
 * Properties and equipment live in properties.service.ts.
 */
import {
  and,
  asc,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  isNull,
  ne,
  not,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  type ContactDto,
  type contactCreateSchema,
  type contactUpdateSchema,
  type CustomerDetailDto,
  type CustomerListItemDto,
  type customerCreateSchema,
  type customerListQuerySchema,
  type customerUpdateSchema,
  type CustomerType,
  type DuplicateMatchDto,
  type MembershipStatus,
  type Page,
  type PageQuery,
  type PortalUserAdminDto,
  type portalUserUpdateSchema,
  type RegistrationApproveResultDto,
  type registrationApproveSchema,
  type RegistrationDto,
  type RegistrationMatchDto,
  type RegistrationVerifiedChannel,
  type SmsConsentSource,
} from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import {
  attachments,
  customerContacts,
  customers,
  equipment,
  estimates,
  invoices,
  jobs,
  memberships,
  payments,
  portalUsers,
  properties,
  savedPaymentMethods,
  serviceRequests,
  sessions,
} from '../../db/schema';
import { audit } from '../../lib/audit';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { getPricingMembership } from '../memberships/service';
import { notify } from '../notifications/service';
import { escapeLike, formatAddress } from './address';
import { decodeCursor, encodeCursor, epochMs, timeIdCursorSchema } from './cursor';
import {
  toContactDto,
  toCustomerListItemDto,
  toDuplicateMatchDto,
  toMembershipSummaryDto,
  toPortalUserAdminDto,
  toPropertyDto,
  type ContactRow,
  type CustomerRow,
  type EquipmentRow,
  type MembershipRow,
  type PortalUserRow,
  type PropertyRow,
} from './dto';
import { insertProperty } from './properties.service';
import { runAll } from './run-all';

export type CustomerCreateData = z.output<typeof customerCreateSchema>;
export type CustomerUpdateData = z.output<typeof customerUpdateSchema>;
export type ContactCreateData = z.output<typeof contactCreateSchema>;
export type ContactUpdateData = z.output<typeof contactUpdateSchema>;

/** Membership statuses that count as "has a membership" in lists and filters. */
export const CURRENT_MEMBERSHIP_STATUSES: MembershipStatus[] = ['active', 'past_due', 'paused'];
const OPEN_JOB_STATUSES = ['unscheduled', 'scheduled', 'en_route', 'in_progress'] as const;
const OPEN_ESTIMATE_STATUSES = ['sent', 'viewed'] as const;
const UNPAID_INVOICE_STATUSES = ['open', 'partially_paid'] as const;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Name used in lists and search: the company for businesses, the person for homes. */
export function computeDisplayName(
  type: CustomerType,
  names: { firstName?: string | null; lastName?: string | null; companyName?: string | null },
): string {
  const person = [names.firstName, names.lastName].filter(Boolean).join(' ').trim();
  if (type === 'commercial') return (names.companyName ?? '').trim() || person;
  return person || (names.companyName ?? '').trim();
}

export async function getCustomerRow(db: DbOrTx, id: string): Promise<CustomerRow> {
  const [row] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
  if (!row) throw notFound('Customer');
  return row;
}

export async function customerExists(db: DbOrTx, id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: customers.id })
    .from(customers)
    .where(eq(customers.id, id))
    .limit(1);
  return Boolean(row);
}

/** Signs a portal user out everywhere. */
export async function revokePortalSessions(db: DbOrTx, portalUserId: string): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(sessions.subjectType, 'portal'),
        eq(sessions.subjectId, portalUserId),
        isNull(sessions.revokedAt),
      ),
    );
}

export type ConsentSubject = 'customer' | 'customer_contact' | 'portal_user';

/** Audit entry for every SMS consent change (TCPA record: who, when, where, which number). */
export async function auditSmsConsent(
  db: DbOrTx,
  request: FastifyRequest | null,
  entry: {
    subject: ConsentSubject;
    subjectId: string;
    customerId: string | null;
    consent: boolean;
    source: SmsConsentSource | null;
    at: Date;
    phone: string | null;
    reason?: string;
  },
): Promise<void> {
  await audit(db, request, {
    action: `${entry.subject === 'customer_contact' ? 'contact' : entry.subject}.sms_consent_changed`,
    entityType: entry.subject,
    entityId: entry.subjectId,
    metadata: {
      customerId: entry.customerId,
      consent: entry.consent,
      source: entry.source,
      at: entry.at.toISOString(),
      phone: entry.phone,
      ...(entry.reason ? { reason: entry.reason } : {}),
    },
  });
}

interface ConsentPlan {
  set: { smsConsent: boolean; smsConsentAt: Date; smsConsentSource: string | null } | null;
  reason?: string;
}

/**
 * Works out the consent change for an update. Consent belongs to a phone
 * number, so changing the number clears it unless the same request confirms it.
 */
function planConsentChange(
  current: { smsConsent: boolean; phone: string | null },
  input: { smsConsent?: boolean; smsConsentSource?: SmsConsentSource; phone?: string | null },
  now: Date,
): ConsentPlan & { nextPhone: string | null; nextConsent: boolean } {
  const nextPhone = input.phone !== undefined ? input.phone : current.phone;
  const phoneChanged = input.phone !== undefined && input.phone !== current.phone;
  let nextConsent = input.smsConsent ?? current.smsConsent;
  let reason: string | undefined;
  if (phoneChanged && input.smsConsent === undefined && current.smsConsent) {
    nextConsent = false;
    reason = 'phone_changed';
  }
  if (nextConsent && !nextPhone) {
    throw badRequest('Some fields are not valid', {
      phone: ['A phone number is needed for text messages'],
    });
  }
  const changed = nextConsent !== current.smsConsent || (phoneChanged && nextConsent);
  if (!changed) return { set: null, nextPhone, nextConsent };
  return {
    set: {
      smsConsent: nextConsent,
      smsConsentAt: now,
      smsConsentSource: reason ? null : (input.smsConsentSource ?? 'office_phone'),
    },
    ...(reason ? { reason } : {}),
    nextPhone,
    nextConsent,
  };
}

// ---------------------------------------------------------------------------
// List and search
// ---------------------------------------------------------------------------

const customerCursorSchema = z.tuple([z.string().max(300), z.uuid()]);

/** Loads the address, property count and membership badge for a page of customers. */
async function toListItems(db: DbOrTx, rows: CustomerRow[]): Promise<CustomerListItemDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [propRows, memberRows] = await runAll(
    db,
    () =>
      db
        .select()
        .from(properties)
        .where(and(inArray(properties.customerId, ids), isNull(properties.archivedAt)))
        .orderBy(desc(properties.isBilling), asc(properties.createdAt)),
    () =>
      db
        .select({
          customerId: memberships.customerId,
          plan: memberships.plan,
          status: memberships.status,
        })
        .from(memberships)
        .where(
          and(
            inArray(memberships.customerId, ids),
            inArray(memberships.status, CURRENT_MEMBERSHIP_STATUSES),
          ),
        )
        .orderBy(desc(memberships.createdAt)),
  );
  const propsBy = new Map<string, PropertyRow[]>();
  for (const p of propRows) {
    const list = propsBy.get(p.customerId) ?? [];
    list.push(p);
    propsBy.set(p.customerId, list);
  }
  const memberBy = new Map<string, Pick<MembershipRow, 'plan' | 'status'>>();
  for (const m of memberRows) if (!memberBy.has(m.customerId)) memberBy.set(m.customerId, m);
  return rows.map((c) => {
    const props = propsBy.get(c.id) ?? [];
    return toCustomerListItemDto(c, {
      primaryAddress: props[0] ?? null,
      propertyCount: props.length,
      membership: memberBy.get(c.id) ?? null,
    });
  });
}

export async function listCustomers(
  db: DbOrTx,
  query: z.output<typeof customerListQuerySchema>,
): Promise<Page<CustomerListItemDto>> {
  const conditions: SQL[] = [];
  if (query.status !== 'all') conditions.push(eq(customers.status, query.status));
  if (query.type) conditions.push(eq(customers.type, query.type));
  if (query.hasMembership !== undefined) {
    const hasCurrent = exists(
      db
        .select({ one: sql`1` })
        .from(memberships)
        .where(
          and(
            eq(memberships.customerId, customers.id),
            inArray(memberships.status, CURRENT_MEMBERSHIP_STATUSES),
          ),
        ),
    );
    conditions.push(query.hasMembership ? hasCurrent : not(hasCurrent));
  }
  if (query.q) {
    const pattern = `%${escapeLike(query.q)}%`;
    // Phones are stored as E.164, so "(305) 555-01" is searched as its digits.
    const digits = query.q.replace(/\D/g, '');
    const looksLikePhone = /^[\d\s()+.-]+$/.test(query.q) && digits.length >= 3;
    const phonePattern = looksLikePhone ? `%${digits}%` : null;
    const matches: SQL[] = [
      ilike(customers.displayName, pattern),
      ilike(customers.companyName, pattern),
      ilike(customers.email, pattern),
      exists(
        db
          .select({ one: sql`1` })
          .from(properties)
          .where(
            and(
              eq(properties.customerId, customers.id),
              or(
                ilike(properties.line1, pattern),
                ilike(properties.line2, pattern),
                ilike(properties.city, pattern),
                ilike(properties.zip, pattern),
                ilike(properties.label, pattern),
              ),
            ),
          ),
      ),
      exists(
        db
          .select({ one: sql`1` })
          .from(customerContacts)
          .where(
            and(
              eq(customerContacts.customerId, customers.id),
              or(
                ilike(customerContacts.name, pattern),
                ilike(customerContacts.email, pattern),
                ...(phonePattern ? [ilike(customerContacts.phone, phonePattern)] : []),
              ),
            ),
          ),
      ),
    ];
    if (phonePattern) matches.push(ilike(customers.phone, phonePattern));
    conditions.push(or(...matches)!);
  }
  const cursor = decodeCursor(customerCursorSchema, query.cursor);
  if (cursor) {
    conditions.push(
      sql`(lower(${customers.displayName}), ${customers.id}) > (${cursor[0]}, ${cursor[1]}::uuid)`,
    );
  }

  // The sort key comes from Postgres so the cursor compares exactly like ORDER BY does.
  const sortKey = sql<string>`lower(${customers.displayName})`;
  const rows = await db
    .select({ customer: customers, sortKey })
    .from(customers)
    .where(and(...conditions))
    .orderBy(sortKey, asc(customers.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  return {
    items: await toListItems(
      db,
      page.map((r) => r.customer),
    ),
    nextCursor:
      rows.length > query.limit && last ? encodeCursor([last.sortKey, last.customer.id]) : null,
  };
}

/** Other customers already using this phone or email. */
export async function findDuplicates(
  db: DbOrTx,
  input: { phone?: string | null; email?: string | null; excludeId?: string },
): Promise<DuplicateMatchDto[]> {
  const matchers: SQL[] = [];
  if (input.phone) matchers.push(eq(customers.phone, input.phone));
  if (input.email) matchers.push(eq(customers.email, input.email));
  if (matchers.length === 0) return [];
  const rows = await db
    .select()
    .from(customers)
    .where(and(or(...matchers), input.excludeId ? ne(customers.id, input.excludeId) : undefined))
    .orderBy(asc(customers.displayName))
    .limit(10);
  return rows.map((c) => {
    const matchedOn: ('phone' | 'email')[] = [];
    if (input.phone && c.phone === input.phone) matchedOn.push('phone');
    if (input.email && c.email === input.email) matchedOn.push('email');
    return toDuplicateMatchDto(c, matchedOn);
  });
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

const countExpr = sql<number>`count(*)::int`;
/** A scalar subquery as a number column. */
const scalar = (query: SQLWrapper) => sql<number>`${query}`.mapWith(Number);

export async function getCustomerDetail(db: DbOrTx, id: string): Promise<CustomerDetailDto> {
  const c = await getCustomerRow(db, id);
  const [contactRows, propRows, portalRows, memberRows, pricingMembership, stats] = await runAll(
    db,
    () =>
      db
        .select()
        .from(customerContacts)
        .where(eq(customerContacts.customerId, id))
        .orderBy(desc(customerContacts.isPrimary), asc(customerContacts.name)),
    () =>
      db
        .select()
        .from(properties)
        .where(eq(properties.customerId, id))
        .orderBy(
          sql`${properties.archivedAt} is not null`,
          desc(properties.isBilling),
          asc(properties.createdAt),
        ),
    () =>
      db
        .select()
        .from(portalUsers)
        .where(
          and(
            eq(portalUsers.customerId, id),
            ne(portalUsers.status, 'deleted'),
            isNull(portalUsers.deletedAt),
          ),
        )
        .orderBy(asc(portalUsers.createdAt)),
    () =>
      db
        .select()
        .from(memberships)
        .where(and(eq(memberships.customerId, id), ne(memberships.status, 'canceled')))
        .orderBy(desc(memberships.createdAt)),
    () => getPricingMembership(db, id),
    () =>
      db
        .select({
          jobs: scalar(db.select({ n: countExpr }).from(jobs).where(eq(jobs.customerId, id))),
          openJobs: scalar(
            db
              .select({ n: countExpr })
              .from(jobs)
              .where(and(eq(jobs.customerId, id), inArray(jobs.status, [...OPEN_JOB_STATUSES]))),
          ),
          estimates: scalar(
            db.select({ n: countExpr }).from(estimates).where(eq(estimates.customerId, id)),
          ),
          openEstimates: scalar(
            db
              .select({ n: countExpr })
              .from(estimates)
              .where(
                and(
                  eq(estimates.customerId, id),
                  inArray(estimates.status, [...OPEN_ESTIMATE_STATUSES]),
                ),
              ),
          ),
          invoices: scalar(
            db.select({ n: countExpr }).from(invoices).where(eq(invoices.customerId, id)),
          ),
          unpaidInvoices: scalar(
            db
              .select({ n: countExpr })
              .from(invoices)
              .where(
                and(
                  eq(invoices.customerId, id),
                  inArray(invoices.status, [...UNPAID_INVOICE_STATUSES]),
                ),
              ),
          ),
          openRequests: scalar(
            db
              .select({ n: countExpr })
              .from(serviceRequests)
              .where(and(eq(serviceRequests.customerId, id), eq(serviceRequests.status, 'new'))),
          ),
          balance: scalar(openBalanceQuery(db, id)),
        })
        .from(customers)
        .where(eq(customers.id, id))
        .then((rows) => rows[0]!),
  );
  const propIds = propRows.map((p) => p.id);
  const equipmentRows: EquipmentRow[] = propIds.length
    ? await db
        .select()
        .from(equipment)
        .where(inArray(equipment.propertyId, propIds))
        .orderBy(asc(equipment.createdAt))
    : [];
  const equipmentBy = new Map<string, EquipmentRow[]>();
  for (const e of equipmentRows) {
    const list = equipmentBy.get(e.propertyId) ?? [];
    list.push(e);
    equipmentBy.set(e.propertyId, list);
  }

  return {
    id: c.id,
    type: c.type,
    status: c.status,
    displayName: c.displayName,
    companyName: c.companyName,
    firstName: c.firstName,
    lastName: c.lastName,
    phone: c.phone,
    email: c.email,
    language: c.language,
    smsConsent: c.smsConsent,
    smsConsentAt: c.smsConsentAt ? c.smsConsentAt.toISOString() : null,
    smsConsentSource: c.smsConsentSource,
    emailOptOut: c.emailOptOut,
    internalNotes: c.internalNotes,
    externalRef: c.externalRef,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    contacts: contactRows.map(toContactDto),
    properties: propRows.map((p) => toPropertyDto(p, equipmentBy.get(p.id) ?? [])),
    portalUsers: portalRows.map(toPortalUserAdminDto),
    counts: {
      properties: propRows.filter((p) => !p.archivedAt).length,
      equipment: equipmentRows.length,
      jobs: stats.jobs,
      openJobs: stats.openJobs,
      estimates: stats.estimates,
      openEstimates: stats.openEstimates,
      invoices: stats.invoices,
      unpaidInvoices: stats.unpaidInvoices,
      openRequests: stats.openRequests,
    },
    openBalanceCents: stats.balance,
    membership: pricingMembership
      ? {
          plan: pricingMembership.plan,
          status: pricingMembership.status,
          startedAt: pricingMembership.startedAt.toISOString(),
        }
      : null,
    memberships: memberRows.map(toMembershipSummaryDto),
  };
}

function openBalanceQuery(db: DbOrTx, customerId: string) {
  return db
    .select({
      total: sql<number>`coalesce(sum(${invoices.totalCents} - ${invoices.amountPaidCents}), 0)::int`,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.customerId, customerId),
        inArray(invoices.status, [...UNPAID_INVOICE_STATUSES]),
      ),
    );
}

/** Sum of the balances of open and partially paid invoices, in cents. */
export async function openBalanceCents(db: DbOrTx, customerId: string): Promise<number> {
  const [row] = await openBalanceQuery(db, customerId);
  return row?.total ?? 0;
}

// ---------------------------------------------------------------------------
// Create, update, archive, delete
// ---------------------------------------------------------------------------

export interface CreateCustomerOptions {
  createdById: string | null;
  /** Overrides the staff-picked consent source (e.g. "client_app" when approving a registration). */
  consentSource?: SmsConsentSource;
  externalRef?: string | null;
}

/** Creates a customer with its optional first property and contacts. Run inside a transaction. */
export async function createCustomer(
  tx: DbOrTx,
  request: FastifyRequest | null,
  input: CustomerCreateData,
  options: CreateCustomerOptions,
): Promise<CustomerRow> {
  const now = new Date();
  const displayName = computeDisplayName(input.type, input);
  if (!displayName) {
    throw badRequest('Some fields are not valid', {
      [input.type === 'commercial' ? 'companyName' : 'firstName']: ['Enter a name'],
    });
  }
  const consentSource = options.consentSource ?? input.smsConsentSource;
  const [row] = await tx
    .insert(customers)
    .values({
      type: input.type,
      displayName,
      companyName: input.companyName ?? null,
      firstName: input.firstName ?? null,
      lastName: input.lastName ?? null,
      phone: input.phone ?? null,
      email: input.email ?? null,
      language: input.language,
      smsConsent: input.smsConsent,
      smsConsentAt: input.smsConsent ? now : null,
      smsConsentSource: input.smsConsent ? consentSource : null,
      emailOptOut: input.emailOptOut,
      internalNotes: input.internalNotes ?? null,
      externalRef: options.externalRef ?? null,
      createdById: options.createdById,
    })
    .returning();
  const customer = row!;

  if (input.property) await insertProperty(tx, customer.id, input.property);

  let primaryTaken = false;
  for (const contact of input.contacts) {
    const isPrimary: boolean = contact.isPrimary && !primaryTaken;
    primaryTaken ||= isPrimary;
    const created = await insertContactRow(tx, customer.id, { ...contact, isPrimary }, now);
    if (created.smsConsent) {
      await auditSmsConsent(tx, request, {
        subject: 'customer_contact',
        subjectId: created.id,
        customerId: customer.id,
        consent: true,
        source: contact.smsConsentSource,
        at: now,
        phone: created.phone,
      });
    }
  }

  await audit(tx, request, {
    action: 'customer.created',
    entityType: 'customer',
    entityId: customer.id,
    metadata: {
      type: customer.type,
      withProperty: Boolean(input.property),
      contacts: input.contacts.length,
    },
  });
  if (customer.smsConsent) {
    await auditSmsConsent(tx, request, {
      subject: 'customer',
      subjectId: customer.id,
      customerId: customer.id,
      consent: true,
      source: consentSource,
      at: now,
      phone: customer.phone,
    });
  }
  return customer;
}

export async function updateCustomer(
  tx: DbOrTx,
  request: FastifyRequest | null,
  id: string,
  input: CustomerUpdateData,
): Promise<CustomerRow> {
  const current = await getCustomerRow(tx, id);
  const now = new Date();
  const type = input.type ?? current.type;
  const names = {
    firstName: input.firstName !== undefined ? input.firstName : current.firstName,
    lastName: input.lastName !== undefined ? input.lastName : current.lastName,
    companyName: input.companyName !== undefined ? input.companyName : current.companyName,
  };
  if (type === 'commercial' && !names.companyName) {
    throw badRequest('Some fields are not valid', { companyName: ['Enter the company name'] });
  }
  const displayName = computeDisplayName(type, names);
  if (!displayName)
    throw badRequest('Some fields are not valid', { firstName: ["Enter the customer's name"] });

  const consent = planConsentChange(current, input, now);
  const changes: Partial<typeof customers.$inferInsert> = {
    type,
    displayName,
    ...names,
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
    ...(input.email !== undefined ? { email: input.email } : {}),
    ...(input.language !== undefined ? { language: input.language } : {}),
    ...(input.emailOptOut !== undefined ? { emailOptOut: input.emailOptOut } : {}),
    ...(input.internalNotes !== undefined ? { internalNotes: input.internalNotes } : {}),
    ...(consent.set ?? {}),
  };
  const [row] = await tx.update(customers).set(changes).where(eq(customers.id, id)).returning();

  const changedFields = Object.keys(input).filter(
    (k) => k !== 'smsConsentSource' && k !== 'internalNotes',
  );
  if (input.internalNotes !== undefined) changedFields.push('internalNotes');
  await audit(tx, request, {
    action: 'customer.updated',
    entityType: 'customer',
    entityId: id,
    metadata: { fields: changedFields },
  });
  if (consent.set) {
    await auditSmsConsent(tx, request, {
      subject: 'customer',
      subjectId: id,
      customerId: id,
      consent: consent.set.smsConsent,
      source: consent.set.smsConsentSource as SmsConsentSource | null,
      at: now,
      phone: consent.nextPhone,
      ...(consent.reason ? { reason: consent.reason } : {}),
    });
  }
  return row!;
}

export async function setCustomerStatus(
  tx: DbOrTx,
  request: FastifyRequest | null,
  id: string,
  status: 'active' | 'archived',
): Promise<void> {
  const current = await getCustomerRow(tx, id);
  if (current.status === status) return;
  await tx.update(customers).set({ status }).where(eq(customers.id, id));
  await audit(tx, request, {
    action: status === 'archived' ? 'customer.archived' : 'customer.restored',
    entityType: 'customer',
    entityId: id,
  });
}

/**
 * Deletes a customer that has no jobs, estimates, invoices, payments or
 * memberships (409 otherwise: archive it instead). Returns the storage keys of
 * its files so the caller can remove them after the transaction commits.
 */
export interface DeletedCustomerCleanup {
  /** Storage keys of the customer's files (photos, PDFs, signatures). */
  files: string[];
  /** The Stripe customer and its saved payment methods, to delete at Stripe after commit (payments module). */
  stripeCustomerId: string | null;
  stripePaymentMethodIds: string[];
}

export async function deleteCustomer(
  tx: DbOrTx,
  request: FastifyRequest | null,
  id: string,
): Promise<DeletedCustomerCleanup> {
  const current = await getCustomerRow(tx, id);
  const [linked] = await tx
    .select({
      any: sql<boolean>`${exists(
        tx
          .select({ one: sql`1` })
          .from(jobs)
          .where(eq(jobs.customerId, id)),
      )}
        or ${exists(
          tx
            .select({ one: sql`1` })
            .from(estimates)
            .where(eq(estimates.customerId, id)),
        )}
        or ${exists(
          tx
            .select({ one: sql`1` })
            .from(invoices)
            .where(eq(invoices.customerId, id)),
        )}
        or ${exists(
          tx
            .select({ one: sql`1` })
            .from(payments)
            .where(eq(payments.customerId, id)),
        )}
        or ${exists(
          tx
            .select({ one: sql`1` })
            .from(memberships)
            .where(eq(memberships.customerId, id)),
        )}`,
    })
    .from(customers)
    .where(eq(customers.id, id));
  if (linked?.any) {
    throw conflict(
      'This customer has jobs, estimates, invoices or a membership, so it cannot be deleted. Archive it instead.',
    );
  }

  const files = await tx
    .select({ key: attachments.storageKey })
    .from(attachments)
    .where(eq(attachments.customerId, id));
  // The cascade removes the saved-method rows; remember the Stripe ids so the route can detach them.
  const stripeMethods = await tx
    .select({ id: savedPaymentMethods.stripePaymentMethodId })
    .from(savedPaymentMethods)
    .where(and(eq(savedPaymentMethods.customerId, id), isNull(savedPaymentMethods.detachedAt)));

  const linkedUsers = await tx
    .update(portalUsers)
    .set({ status: 'disabled', customerId: null, contactId: null })
    .where(eq(portalUsers.customerId, id))
    .returning({ id: portalUsers.id });
  for (const u of linkedUsers) await revokePortalSessions(tx, u.id);

  await tx.delete(customers).where(eq(customers.id, id));
  await audit(tx, request, {
    action: 'customer.deleted',
    entityType: 'customer',
    entityId: id,
    metadata: {
      displayName: current.displayName,
      type: current.type,
      portalUsersDisabled: linkedUsers.length,
      stripeCustomerId: current.stripeCustomerId,
      savedPaymentMethods: stripeMethods.length,
    },
  });
  return {
    files: files.map((f) => f.key),
    stripeCustomerId: current.stripeCustomerId,
    stripePaymentMethodIds: stripeMethods.map((m) => m.id),
  };
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

async function insertContactRow(
  tx: DbOrTx,
  customerId: string,
  input: ContactCreateData,
  now: Date,
): Promise<ContactRow> {
  if (input.isPrimary) {
    await tx
      .update(customerContacts)
      .set({ isPrimary: false })
      .where(eq(customerContacts.customerId, customerId));
  }
  const [row] = await tx
    .insert(customerContacts)
    .values({
      customerId,
      name: input.name,
      role: input.role ?? null,
      phone: input.phone ?? null,
      email: input.email ?? null,
      language: input.language,
      canApprove: input.canApprove,
      isPrimary: input.isPrimary,
      smsConsent: input.smsConsent,
      smsConsentAt: input.smsConsent ? now : null,
      smsConsentSource: input.smsConsent ? input.smsConsentSource : null,
    })
    .returning();
  return row!;
}

export async function listContacts(db: DbOrTx, customerId: string): Promise<ContactDto[]> {
  if (!(await customerExists(db, customerId))) throw notFound('Customer');
  const rows = await db
    .select()
    .from(customerContacts)
    .where(eq(customerContacts.customerId, customerId))
    .orderBy(desc(customerContacts.isPrimary), asc(customerContacts.name));
  return rows.map(toContactDto);
}

async function getContactRow(
  db: DbOrTx,
  customerId: string,
  contactId: string,
): Promise<ContactRow> {
  const [row] = await db
    .select()
    .from(customerContacts)
    .where(and(eq(customerContacts.id, contactId), eq(customerContacts.customerId, customerId)))
    .limit(1);
  if (!row) throw notFound('Contact');
  return row;
}

export async function createContact(
  tx: DbOrTx,
  request: FastifyRequest | null,
  customerId: string,
  input: ContactCreateData,
): Promise<ContactRow> {
  if (!(await customerExists(tx, customerId))) throw notFound('Customer');
  const now = new Date();
  const row = await insertContactRow(tx, customerId, input, now);
  await audit(tx, request, {
    action: 'contact.created',
    entityType: 'customer_contact',
    entityId: row.id,
    metadata: { customerId },
  });
  if (row.smsConsent) {
    await auditSmsConsent(tx, request, {
      subject: 'customer_contact',
      subjectId: row.id,
      customerId,
      consent: true,
      source: input.smsConsentSource,
      at: now,
      phone: row.phone,
    });
  }
  return row;
}

export async function updateContact(
  tx: DbOrTx,
  request: FastifyRequest | null,
  customerId: string,
  contactId: string,
  input: ContactUpdateData,
): Promise<ContactRow> {
  const current = await getContactRow(tx, customerId, contactId);
  const now = new Date();
  const consent = planConsentChange(current, input, now);
  if (input.isPrimary) {
    await tx
      .update(customerContacts)
      .set({ isPrimary: false })
      .where(and(eq(customerContacts.customerId, customerId), ne(customerContacts.id, contactId)));
  }
  const [row] = await tx
    .update(customerContacts)
    .set({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.role !== undefined ? { role: input.role } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.email !== undefined ? { email: input.email } : {}),
      ...(input.language !== undefined ? { language: input.language } : {}),
      ...(input.canApprove !== undefined ? { canApprove: input.canApprove } : {}),
      ...(input.isPrimary !== undefined ? { isPrimary: input.isPrimary } : {}),
      ...(consent.set ?? {}),
    })
    .where(eq(customerContacts.id, contactId))
    .returning();
  await audit(tx, request, {
    action: 'contact.updated',
    entityType: 'customer_contact',
    entityId: contactId,
    metadata: { customerId, fields: Object.keys(input).filter((k) => k !== 'smsConsentSource') },
  });
  if (consent.set) {
    await auditSmsConsent(tx, request, {
      subject: 'customer_contact',
      subjectId: contactId,
      customerId,
      consent: consent.set.smsConsent,
      source: consent.set.smsConsentSource as SmsConsentSource | null,
      at: now,
      phone: consent.nextPhone,
      ...(consent.reason ? { reason: consent.reason } : {}),
    });
  }
  return row!;
}

export async function deleteContact(
  tx: DbOrTx,
  request: FastifyRequest | null,
  customerId: string,
  contactId: string,
): Promise<void> {
  const current = await getContactRow(tx, customerId, contactId);
  await tx.delete(customerContacts).where(eq(customerContacts.id, contactId));
  await audit(tx, request, {
    action: 'contact.deleted',
    entityType: 'customer_contact',
    entityId: contactId,
    metadata: { customerId, name: current.name },
  });
}

// ---------------------------------------------------------------------------
// Portal users of a customer
// ---------------------------------------------------------------------------

export async function listPortalUsers(
  db: DbOrTx,
  customerId: string,
): Promise<PortalUserAdminDto[]> {
  if (!(await customerExists(db, customerId))) throw notFound('Customer');
  const rows = await db
    .select()
    .from(portalUsers)
    .where(
      and(
        eq(portalUsers.customerId, customerId),
        ne(portalUsers.status, 'deleted'),
        isNull(portalUsers.deletedAt),
      ),
    )
    .orderBy(asc(portalUsers.createdAt));
  return rows.map(toPortalUserAdminDto);
}

async function getPortalUserRow(db: DbOrTx, id: string): Promise<PortalUserRow> {
  const [row] = await db
    .select()
    .from(portalUsers)
    .where(
      and(eq(portalUsers.id, id), isNull(portalUsers.deletedAt), ne(portalUsers.status, 'deleted')),
    )
    .limit(1);
  if (!row) throw notFound('Account');
  return row;
}

export async function updatePortalUser(
  tx: DbOrTx,
  request: FastifyRequest | null,
  id: string,
  input: z.output<typeof portalUserUpdateSchema>,
): Promise<PortalUserRow> {
  const current = await getPortalUserRow(tx, id);
  if (!current.customerId || (current.status !== 'active' && current.status !== 'disabled')) {
    throw conflict('This account is not linked to a customer yet. Approve the registration first.');
  }
  const [row] = await tx
    .update(portalUsers)
    .set({
      ...(input.canApprove !== undefined ? { canApprove: input.canApprove } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    })
    .where(eq(portalUsers.id, id))
    .returning();
  if (input.status === 'disabled') await revokePortalSessions(tx, id);
  await audit(tx, request, {
    action: 'portal_user.updated',
    entityType: 'portal_user',
    entityId: id,
    metadata: {
      customerId: current.customerId,
      ...(input.status !== undefined ? { status: { from: current.status, to: input.status } } : {}),
      ...(input.canApprove !== undefined
        ? { canApprove: { from: current.canApprove, to: input.canApprove } }
        : {}),
    },
  });
  return row!;
}

// ---------------------------------------------------------------------------
// Registrations (new sign-ups from the client app)
// ---------------------------------------------------------------------------

/** Which contact of a sign-up can be trusted: the one a code went to, once the person confirmed it. */
export function registrationVerification(
  user: Pick<PortalUserRow, 'phone' | 'email' | 'lastLoginAt'>,
): { channel: RegistrationVerifiedChannel | null; signInChannel: RegistrationVerifiedChannel | null } {
  const signInChannel: RegistrationVerifiedChannel | null = user.phone ? 'phone' : user.email ? 'email' : null;
  return { signInChannel, channel: user.lastLoginAt ? signInChannel : null };
}

async function suggestMatches(db: DbOrTx, user: PortalUserRow): Promise<RegistrationMatchDto[]> {
  // Only the sign-in contact is matched: a second contact typed at sign-up (older rows keep it in the
  // other column) was never confirmed by anyone and must not point the office at another customer.
  const { signInChannel, channel: verifiedChannel } = registrationVerification(user);
  const phoneMatch = user.phone && signInChannel === 'phone'
    ? or(
        eq(customers.phone, user.phone),
        exists(
          db
            .select({ one: sql`1` })
            .from(customerContacts)
            .where(
              and(
                eq(customerContacts.customerId, customers.id),
                eq(customerContacts.phone, user.phone),
              ),
            ),
        ),
      )!
    : sql`false`;
  const emailMatch = user.email && signInChannel === 'email'
    ? or(
        eq(customers.email, user.email),
        exists(
          db
            .select({ one: sql`1` })
            .from(customerContacts)
            .where(
              and(
                eq(customerContacts.customerId, customers.id),
                eq(customerContacts.email, user.email),
              ),
            ),
        ),
      )!
    : sql`false`;
  const name = user.name.trim();
  const nameMatch =
    name.length >= 3
      ? or(
          ilike(customers.displayName, `%${escapeLike(name)}%`),
          exists(
            db
              .select({ one: sql`1` })
              .from(customerContacts)
              .where(
                and(
                  eq(customerContacts.customerId, customers.id),
                  ilike(customerContacts.name, `%${escapeLike(name)}%`),
                ),
              ),
          ),
        )!
      : sql`false`;

  const rows = await db
    .select({
      customer: customers,
      byPhone: sql<boolean>`(${phoneMatch})`,
      byEmail: sql<boolean>`(${emailMatch})`,
      byName: sql<boolean>`(${nameMatch})`,
    })
    .from(customers)
    .where(or(phoneMatch, emailMatch, nameMatch))
    .orderBy(
      desc(sql`(${phoneMatch})::int + (${emailMatch})::int + (${nameMatch})::int`),
      asc(customers.displayName),
    )
    .limit(5);
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.customer.id);
  const props = await db
    .select()
    .from(properties)
    .where(and(inArray(properties.customerId, ids), isNull(properties.archivedAt)))
    .orderBy(desc(properties.isBilling), asc(properties.createdAt));
  const firstProp = new Map<string, PropertyRow>();
  for (const p of props) if (!firstProp.has(p.customerId)) firstProp.set(p.customerId, p);

  return rows.map(({ customer: c, byPhone, byEmail, byName }) => {
    const matchedOn: RegistrationMatchDto['matchedOn'] = [];
    if (byPhone) matchedOn.push('phone');
    if (byEmail) matchedOn.push('email');
    if (byName) matchedOn.push('name');
    const p = firstProp.get(c.id);
    return {
      customerId: c.id,
      type: c.type,
      status: c.status,
      displayName: c.displayName,
      phone: c.phone,
      email: c.email,
      primaryAddress: p ? formatAddress(p) : null,
      matchedOn,
      verified: (byPhone && verifiedChannel === 'phone') || (byEmail && verifiedChannel === 'email'),
    };
  });
}

/** Pending sign-ups, oldest first, each with suggested customer matches. */
export async function listRegistrations(
  db: DbOrTx,
  query: PageQuery,
): Promise<Page<RegistrationDto>> {
  const createdMs = epochMs(portalUsers.createdAt);
  const conditions: SQL[] = [eq(portalUsers.status, 'pending'), isNull(portalUsers.deletedAt)];
  if (query.q) {
    const pattern = `%${escapeLike(query.q)}%`;
    conditions.push(
      or(
        ilike(portalUsers.name, pattern),
        ilike(portalUsers.email, pattern),
        ilike(portalUsers.phone, pattern),
      )!,
    );
  }
  const cursor = decodeCursor(timeIdCursorSchema, query.cursor);
  if (cursor)
    conditions.push(sql`(${createdMs}, ${portalUsers.id}) > (${cursor[0]}, ${cursor[1]}::uuid)`);
  const rows = await db
    .select({ user: portalUsers, createdMs })
    .from(portalUsers)
    .where(and(...conditions))
    .orderBy(createdMs, asc(portalUsers.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const items: RegistrationDto[] = [];
  for (const { user } of page) {
    const verification = registrationVerification(user);
    items.push({
      id: user.id,
      name: user.name,
      phone: user.phone,
      email: user.email,
      language: user.language,
      signupDetails: user.signupDetails,
      smsConsent: user.smsConsent,
      verifiedChannel: verification.channel,
      verifiedAt: user.lastLoginAt?.toISOString() ?? null,
      createdAt: user.createdAt.toISOString(),
      suggestedMatches: await suggestMatches(db, user),
    });
  }
  const last = page[page.length - 1];
  return {
    items,
    nextCursor:
      rows.length > query.limit && last ? encodeCursor([last.createdMs, last.user.id]) : null,
  };
}

async function getPendingRegistration(tx: DbOrTx, id: string): Promise<PortalUserRow> {
  const [user] = await tx
    .select()
    .from(portalUsers)
    .where(and(eq(portalUsers.id, id), isNull(portalUsers.deletedAt)))
    .limit(1);
  if (!user || user.status === 'deleted') throw notFound('Registration');
  if (user.status !== 'pending') throw conflict('This registration was already handled');
  return user;
}

export async function approveRegistration(
  tx: DbOrTx,
  request: FastifyRequest | null,
  id: string,
  input: z.output<typeof registrationApproveSchema>,
  staffId: string,
  /** Client app address for the welcome message's link. */
  clientAppUrl: string,
): Promise<RegistrationApproveResultDto> {
  const user = await getPendingRegistration(tx, id);
  let customer: CustomerRow;
  let customerCreated = false;
  if (input.customerId) {
    customer = await getCustomerRow(tx, input.customerId);
  } else {
    const data = input.createCustomer!;
    const phone = data.phone ?? user.phone;
    // The person gave consent in the app for their own number: carry it over.
    const carryConsent =
      !data.smsConsent && user.smsConsent && Boolean(user.phone) && phone === user.phone;
    customer = await createCustomer(
      tx,
      request,
      {
        ...data,
        phone,
        email: data.email ?? user.email,
        smsConsent: data.smsConsent || carryConsent,
      },
      { createdById: staffId, ...(carryConsent ? { consentSource: 'client_app' as const } : {}) },
    );
    customerCreated = true;
  }
  if (input.contactId) await getContactRow(tx, customer.id, input.contactId);

  const now = new Date();
  const [updated] = await tx
    .update(portalUsers)
    .set({
      customerId: customer.id,
      contactId: input.contactId ?? null,
      status: 'active',
      canApprove: input.canApprove ?? true,
      approvedById: staffId,
      approvedAt: now,
      rejectedReason: null,
    })
    .where(and(eq(portalUsers.id, id), eq(portalUsers.status, 'pending')))
    .returning();
  if (!updated) throw conflict('This registration was already handled');

  await audit(tx, request, {
    action: 'registration.approved',
    entityType: 'portal_user',
    entityId: id,
    metadata: { customerId: customer.id, customerCreated, canApprove: updated.canApprove },
  });
  await notify(tx, {
    key: 'registration_approved',
    customerId: customer.id,
    portalUserId: id,
    // Greets the person who signed up (for a business, not the company).
    vars: { customerName: user.name, link: clientAppUrl },
    dedupeKey: `registration_approved:${id}`,
    related: { type: 'portal_user', id },
  });
  return { portalUser: toPortalUserAdminDto(updated), customerId: customer.id, customerCreated };
}

export async function rejectRegistration(
  tx: DbOrTx,
  request: FastifyRequest | null,
  id: string,
  reason: string,
): Promise<PortalUserRow> {
  const user = await getPendingRegistration(tx, id);
  const [updated] = await tx
    .update(portalUsers)
    .set({ status: 'rejected', rejectedReason: reason })
    .where(and(eq(portalUsers.id, id), eq(portalUsers.status, 'pending')))
    .returning();
  if (!updated) throw conflict('This registration was already handled');
  await revokePortalSessions(tx, id);
  await audit(tx, request, {
    action: 'registration.rejected',
    entityType: 'portal_user',
    entityId: id,
    metadata: { reason },
  });
  // The person asked for this account: tell them once (their sign-in contact, their language) and how to reach us.
  await notify(tx, {
    key: 'registration_rejected',
    portalUserId: id,
    vars: { customerName: user.name, reason },
    dedupeKey: `registration_rejected:${id}`,
    related: { type: 'portal_user', id },
  });
  return updated;
}
