/**
 * One merged, date-sorted timeline per customer: jobs, estimates, invoices,
 * payments, memberships and service requests (newest first).
 *
 * Ordering is (at desc, kind asc, id desc). Each source table is queried with
 * the exact keyset condition for the cursor, `limit + 1` rows each, and the
 * results are merged in memory, so pages never skip or repeat entries.
 */
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import {
  CUSTOMER_HISTORY_KINDS,
  type CustomerHistoryEntryDto,
  type CustomerHistoryKind,
  type customerHistoryQuerySchema,
  type Page,
} from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import { estimates, invoices, jobs, memberships, payments, serviceRequests } from '../../db/schema';
import { notFound } from '../../lib/errors';
import { decodeCursor, encodeCursor, epochMs } from './cursor';
import { runAll } from './run-all';
import { customerExists } from './service';

const historyCursorSchema = z.tuple([
  z.number().int().nonnegative(),
  z.enum(CUSTOMER_HISTORY_KINDS),
  z.uuid(),
]);
type HistoryCursor = z.output<typeof historyCursorSchema>;

type Entry = CustomerHistoryEntryDto & { atMs: number };

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Keyset condition for one source table given the cursor (see file comment). */
function afterCursor(
  kind: CustomerHistoryKind,
  atMs: SQL<number>,
  idCol: PgColumn,
  cursor: HistoryCursor | null,
): SQL | undefined {
  if (!cursor) return undefined;
  const [ms, cursorKind, id] = cursor;
  if (kind < cursorKind) return sql`${atMs} < ${ms}`;
  if (kind === cursorKind)
    return sql`(${atMs} < ${ms} or (${atMs} = ${ms} and ${idCol} < ${id}::uuid))`;
  return sql`${atMs} <= ${ms}`;
}

export async function getCustomerHistory(
  db: DbOrTx,
  customerId: string,
  query: z.output<typeof customerHistoryQuerySchema>,
): Promise<Page<CustomerHistoryEntryDto>> {
  if (!(await customerExists(db, customerId))) throw notFound('Customer');
  const cursor = decodeCursor(historyCursorSchema, query.cursor);
  const kinds = new Set<CustomerHistoryKind>(
    query.kinds?.length ? query.kinds : CUSTOMER_HISTORY_KINDS,
  );
  const take = query.limit + 1;
  const sources: (() => PromiseLike<Entry[]>)[] = [];

  if (kinds.has('job')) {
    const atMs = epochMs(
      sql`coalesce(${jobs.completedAt}, ${jobs.scheduledStart}, ${jobs.createdAt})`,
    );
    sources.push(() =>
      db
        .select({ row: jobs, atMs })
        .from(jobs)
        .where(and(eq(jobs.customerId, customerId), afterCursor('job', atMs, jobs.id, cursor)))
        .orderBy(desc(atMs), desc(jobs.id))
        .limit(take)
        .then((rows) =>
          rows.map(({ row: j, atMs: ms }) => ({
            kind: 'job' as const,
            id: j.id,
            at: new Date(ms).toISOString(),
            atMs: ms,
            number: j.number,
            type: j.type,
            status: j.status,
            summary: j.summary,
            propertyId: j.propertyId,
            scheduledStart: iso(j.scheduledStart),
            completedAt: iso(j.completedAt),
          })),
        ),
    );
  }

  if (kinds.has('estimate')) {
    const atMs = epochMs(sql`coalesce(${estimates.sentAt}, ${estimates.createdAt})`);
    sources.push(() =>
      db
        .select({
          id: estimates.id,
          number: estimates.number,
          title: estimates.title,
          status: estimates.status,
          jobId: estimates.jobId,
          propertyId: estimates.propertyId,
          atMs,
        })
        .from(estimates)
        .where(
          and(
            eq(estimates.customerId, customerId),
            afterCursor('estimate', atMs, estimates.id, cursor),
          ),
        )
        .orderBy(desc(atMs), desc(estimates.id))
        .limit(take)
        .then((rows) =>
          rows.map((e) => ({
            kind: 'estimate' as const,
            id: e.id,
            at: new Date(e.atMs).toISOString(),
            atMs: e.atMs,
            number: e.number,
            title: e.title,
            status: e.status,
            jobId: e.jobId,
            propertyId: e.propertyId,
          })),
        ),
    );
  }

  if (kinds.has('invoice')) {
    const atMs = epochMs(sql`coalesce(${invoices.issuedAt}, ${invoices.createdAt})`);
    sources.push(() =>
      db
        .select({
          id: invoices.id,
          number: invoices.number,
          status: invoices.status,
          totalCents: invoices.totalCents,
          amountPaidCents: invoices.amountPaidCents,
          jobId: invoices.jobId,
          atMs,
        })
        .from(invoices)
        .where(
          and(
            eq(invoices.customerId, customerId),
            afterCursor('invoice', atMs, invoices.id, cursor),
          ),
        )
        .orderBy(desc(atMs), desc(invoices.id))
        .limit(take)
        .then((rows) =>
          rows.map((inv) => ({
            kind: 'invoice' as const,
            id: inv.id,
            at: new Date(inv.atMs).toISOString(),
            atMs: inv.atMs,
            number: inv.number,
            status: inv.status,
            totalCents: inv.totalCents,
            balanceCents:
              inv.status === 'void' ? 0 : Math.max(0, inv.totalCents - inv.amountPaidCents),
            jobId: inv.jobId,
          })),
        ),
    );
  }

  if (kinds.has('payment')) {
    const atMs = epochMs(sql`coalesce(${payments.receivedAt}, ${payments.createdAt})`);
    sources.push(() =>
      db
        .select({
          id: payments.id,
          method: payments.method,
          status: payments.status,
          amountCents: payments.amountCents,
          refundedCents: payments.refundedCents,
          invoiceId: payments.invoiceId,
          invoiceNumber: invoices.number,
          atMs,
        })
        .from(payments)
        .leftJoin(invoices, eq(invoices.id, payments.invoiceId))
        .where(
          and(
            eq(payments.customerId, customerId),
            afterCursor('payment', atMs, payments.id, cursor),
          ),
        )
        .orderBy(desc(atMs), desc(payments.id))
        .limit(take)
        .then((rows) =>
          rows.map((p) => ({
            kind: 'payment' as const,
            id: p.id,
            at: new Date(p.atMs).toISOString(),
            atMs: p.atMs,
            method: p.method,
            status: p.status,
            amountCents: p.amountCents,
            refundedCents: p.refundedCents,
            invoiceId: p.invoiceId,
            invoiceNumber: p.invoiceNumber,
          })),
        ),
    );
  }

  if (kinds.has('membership')) {
    const atMs = epochMs(sql`coalesce(${memberships.startedAt}, ${memberships.createdAt})`);
    sources.push(() =>
      db
        .select({
          id: memberships.id,
          plan: memberships.plan,
          status: memberships.status,
          priceCents: memberships.priceCents,
          canceledAt: memberships.canceledAt,
          atMs,
        })
        .from(memberships)
        .where(
          and(
            eq(memberships.customerId, customerId),
            afterCursor('membership', atMs, memberships.id, cursor),
          ),
        )
        .orderBy(desc(atMs), desc(memberships.id))
        .limit(take)
        .then((rows) =>
          rows.map((m) => ({
            kind: 'membership' as const,
            id: m.id,
            at: new Date(m.atMs).toISOString(),
            atMs: m.atMs,
            plan: m.plan,
            status: m.status,
            priceCents: m.priceCents,
            canceledAt: iso(m.canceledAt),
          })),
        ),
    );
  }

  if (kinds.has('service_request')) {
    const atMs = epochMs(serviceRequests.createdAt);
    sources.push(() =>
      db
        .select({
          id: serviceRequests.id,
          kind: serviceRequests.kind,
          status: serviceRequests.status,
          description: serviceRequests.description,
          jobId: serviceRequests.jobId,
          atMs,
        })
        .from(serviceRequests)
        .where(
          and(
            eq(serviceRequests.customerId, customerId),
            afterCursor('service_request', atMs, serviceRequests.id, cursor),
          ),
        )
        .orderBy(desc(atMs), desc(serviceRequests.id))
        .limit(take)
        .then((rows) =>
          rows.map((r) => ({
            kind: 'service_request' as const,
            id: r.id,
            at: new Date(r.atMs).toISOString(),
            atMs: r.atMs,
            requestKind: r.kind,
            status: r.status,
            description: r.description,
            jobId: r.jobId,
          })),
        ),
    );
  }

  const merged = (await runAll(db, ...sources)).flat().sort((a, b) => {
    if (a.atMs !== b.atMs) return b.atMs - a.atMs;
    if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  });
  const page = merged.slice(0, query.limit);
  const last = page[page.length - 1];
  return {
    items: page.map(({ atMs: _atMs, ...entry }) => entry as CustomerHistoryEntryDto),
    nextCursor:
      merged.length > query.limit && last ? encodeCursor([last.atMs, last.kind, last.id]) : null,
  };
}
