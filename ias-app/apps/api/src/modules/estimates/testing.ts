/**
 * Test fixtures for the money modules (estimates, invoices, reports).
 * Only imported by *.test.ts files.
 */
import { vi } from 'vitest';
import { and, desc, eq, lte } from 'drizzle-orm';
import type { MembershipPlan, MembershipStatus, PricingMembership } from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import { jobAssignments, jobs, memberships, payments } from '../../db/schema';

/** A real 1x1 PNG, as the signature pad would send it. */
export const SIGNATURE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

export interface JobFixture {
  customerId: string;
  propertyId: string;
  status?: (typeof jobs.$inferInsert)['status'];
  type?: (typeof jobs.$inferInsert)['type'];
  diagnosticVisit?: boolean;
  afterHours?: boolean;
  emergency?: boolean;
  startedAt?: Date | null;
  completedAt?: Date | null;
  technicianIds?: string[];
}

export async function createJob(db: DbOrTx, input: JobFixture): Promise<{ id: string; number: number }> {
  const [job] = await db
    .insert(jobs)
    .values({
      customerId: input.customerId,
      propertyId: input.propertyId,
      type: input.type ?? 'service_call',
      status: input.status ?? 'in_progress',
      summary: 'No cooling upstairs',
      diagnosticVisit: input.diagnosticVisit ?? true,
      afterHours: input.afterHours ?? false,
      emergency: input.emergency ?? false,
      scheduledStart: input.startedAt ?? new Date('2026-12-01T15:00:00Z'),
      scheduledEnd: new Date((input.startedAt ?? new Date('2026-12-01T15:00:00Z')).getTime() + 2 * 3600_000),
      startedAt: input.startedAt === undefined ? new Date('2026-12-01T15:00:00Z') : input.startedAt,
      completedAt: input.completedAt ?? null,
    })
    .returning({ id: jobs.id, number: jobs.number });
  for (const [index, staffUserId] of (input.technicianIds ?? []).entries()) {
    await db.insert(jobAssignments).values({ jobId: job!.id, staffUserId, isLead: index === 0 });
  }
  return job!;
}

export async function completeJob(db: DbOrTx, jobId: string, at = new Date('2026-12-01T17:00:00Z')): Promise<void> {
  await db.update(jobs).set({ status: 'completed', completedAt: at }).where(eq(jobs.id, jobId));
}

export async function createMembership(
  db: DbOrTx,
  customerId: string,
  input: {
    plan?: MembershipPlan;
    status?: MembershipStatus;
    startedAt?: Date;
    priceCents?: number;
    billingInterval?: string;
  } = {},
): Promise<string> {
  const [row] = await db
    .insert(memberships)
    .values({
      customerId,
      plan: input.plan ?? 'deep_freeze',
      status: input.status ?? 'active',
      priceCents: input.priceCents ?? 4900,
      billingInterval: input.billingInterval ?? 'month',
      visitsPerYear: input.plan === 'glacier' ? 4 : 2,
      startedAt: input.startedAt ?? new Date('2026-01-15T12:00:00Z'),
    })
    .returning({ id: memberships.id });
  return row!.id;
}

/**
 * Stand-in for memberships.getPricingMembership in these tests: the newest
 * membership of the customer that had started by `at`.
 */
export async function testPricingMembership(db: DbOrTx, customerId: string, at: Date): Promise<PricingMembership | null> {
  const [row] = await db
    .select()
    .from(memberships)
    .where(and(eq(memberships.customerId, customerId), lte(memberships.startedAt, at)))
    .orderBy(desc(memberships.startedAt))
    .limit(1);
  if (!row || !row.startedAt) return null;
  return { plan: row.plan, status: row.status, startedAt: row.startedAt };
}

export async function addPayment(
  db: DbOrTx,
  input: {
    invoiceId: string;
    customerId: string;
    amountCents: number;
    status?: (typeof payments.$inferInsert)['status'];
    method?: (typeof payments.$inferInsert)['method'];
    refundedCents?: number;
    receivedAt?: Date;
  },
): Promise<string> {
  const [row] = await db
    .insert(payments)
    .values({
      invoiceId: input.invoiceId,
      customerId: input.customerId,
      amountCents: input.amountCents,
      status: input.status ?? 'succeeded',
      method: input.method ?? 'card',
      refundedCents: input.refundedCents ?? 0,
      receivedAt: input.receivedAt ?? new Date(),
    })
    .returning({ id: payments.id });
  return row!.id;
}

/** Collects every key in a JSON value (to prove no cost field is present). */
export function allKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => allKeys(v, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      allKeys(v, out);
    }
  }
  return out;
}

/*
 * Module mocks for vi.mock factories. They keep every real export of the
 * module and replace only the cross-module calls these tests control:
 *   vi.mock('../notifications/service', async (orig) => (await import('./testing')).mockNotifications(await orig<object>()));
 */

/** notify() becomes a spy, so tests can check what would be sent. */
export function mockNotifications(actual: object) {
  return { ...actual, notify: vi.fn(async () => undefined) };
}

/** onInvoiceIssued() becomes a spy (autopay belongs to the payments module). */
export function mockPayments(actual: object) {
  return { ...actual, onInvoiceIssued: vi.fn(async () => undefined) };
}

/** getPricingMembership() reads the memberships table directly (see testPricingMembership). */
export function mockMemberships(actual: object) {
  return { ...actual, getPricingMembership: vi.fn(testPricingMembership) };
}
