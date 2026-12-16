/**
 * Estimates. Owner: money agent.
 * Cross-module contract (keep these signatures): expireEstimates.
 *
 * Every write locks the estimate row (SELECT ... FOR UPDATE) so an edit can
 * never interleave with a signature. Signed estimates are also sealed by
 * database triggers (src/db/sql/guards.sql).
 */
import {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNull,
  lt,
  lte,
  max,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type {
  createEstimateLineSchema,
  createEstimateOptionSchema,
  createEstimateSchema,
  estimateListQuerySchema,
  updateEstimateLineSchema,
  updateEstimateOptionSchema,
  updateEstimateSchema,
} from '@ias/shared';
import {
  estimateNumberLabel,
  formatMoney,
  type EstimateDto,
  type EstimateStatus,
  type EstimateSummaryDto,
  type Language,
  type ManualLineKind,
  type Page,
  type StaffRole,
} from '@ias/shared';
import type { z } from 'zod';
import type { FastifyRequest } from 'fastify';
import type { DbOrTx } from '../../db/client';
import {
  attachments,
  customers,
  estimateLines,
  estimateOptions,
  estimates,
  jobAssignments,
  jobs,
  priceBookItems,
  properties,
} from '../../db/schema';
import { audit } from '../../lib/audit';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { getSettings } from '../../lib/settings';
import type { Storage } from '../../lib/storage';
import { renderEstimatePdf, type EstimatePdfData } from '../../lib/pdf';
import { getPricingMembership } from '../memberships/service';
import { notify } from '../notifications/service';
import { likePattern, lineKindForItem } from '../pricebook/service';
import {
  asSnapshot,
  buildEstimateDocument,
  previewContext,
  priceOptions,
  serviceDateFor,
  snapshotSha256,
  type EstimateBundle,
  type EstimateDocument,
  type EstimateRow,
} from './document';
import { toEstimateDto, toEstimateSummaryDto, type EstimateSummaryRow } from './dto';
import { estimateLink } from './links';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Who is asking, which decides what they can reach. */
export type EstimateScope =
  | { kind: 'staff'; staffId: string; role: StaffRole; includeCosts: boolean }
  | { kind: 'portal'; customerId: string; portalUserId: string; canApprove: boolean };

const isTechnician = (scope: EstimateScope) =>
  scope.kind === 'staff' && scope.role === 'technician';

/** Price book categories that never go on an estimate (added automatically or sold as plans). */
const NOT_ESTIMATE_CATEGORIES = new Set(['diagnostic', 'plan']);

// ---------------------------------------------------------------------------
// Loading and scoping
// ---------------------------------------------------------------------------

export async function isAssignedToJob(
  db: DbOrTx,
  staffUserId: string,
  jobId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ jobId: jobAssignments.jobId })
    .from(jobAssignments)
    .where(and(eq(jobAssignments.jobId, jobId), eq(jobAssignments.staffUserId, staffUserId)));
  return Boolean(row);
}

/** 404 for anything outside the caller's reach (another customer, a technician's other jobs, drafts in the portal). */
async function assertInScope(
  db: DbOrTx,
  estimate: EstimateRow,
  scope: EstimateScope,
): Promise<void> {
  if (scope.kind === 'portal') {
    if (
      estimate.customerId !== scope.customerId ||
      estimate.status === 'draft' ||
      estimate.status === 'void'
    )
      throw notFound('Estimate');
    return;
  }
  if (isTechnician(scope)) {
    if (!estimate.jobId || !(await isAssignedToJob(db, scope.staffId, estimate.jobId)))
      throw notFound('Estimate');
  }
}

async function selectEstimate(
  db: DbOrTx,
  id: string,
  lock: boolean,
): Promise<EstimateRow | undefined> {
  const query = db.select().from(estimates).where(eq(estimates.id, id));
  const [row] = lock ? await query.for('update') : await query;
  return row;
}

export async function loadEstimateBundle(
  db: DbOrTx,
  id: string,
  scope: EstimateScope,
  options: { lock?: boolean } = {},
): Promise<EstimateBundle> {
  const estimate = await selectEstimate(db, id, options.lock ?? false);
  if (!estimate) throw notFound('Estimate');
  await assertInScope(db, estimate, scope);
  const [customer] = await db.select().from(customers).where(eq(customers.id, estimate.customerId));
  const [property] = await db
    .select()
    .from(properties)
    .where(eq(properties.id, estimate.propertyId));
  if (!customer || !property) throw notFound('Estimate');
  const job = estimate.jobId
    ? ((await db.select().from(jobs).where(eq(jobs.id, estimate.jobId)))[0] ?? null)
    : null;
  const optionRows = await db
    .select()
    .from(estimateOptions)
    .where(eq(estimateOptions.estimateId, id))
    .orderBy(asc(estimateOptions.sortOrder), asc(estimateOptions.createdAt));
  const lineRows = optionRows.length
    ? await db
        .select()
        .from(estimateLines)
        .where(
          inArray(
            estimateLines.optionId,
            optionRows.map((o) => o.id),
          ),
        )
        .orderBy(asc(estimateLines.sortOrder), asc(estimateLines.createdAt))
    : [];
  return {
    estimate,
    customer,
    property,
    job,
    options: optionRows.map((o) => ({ ...o, lines: lineRows.filter((l) => l.optionId === o.id) })),
  };
}

/**
 * Customer-facing document: the sealed snapshot when signed, otherwise a live
 * preview priced by the engine with the customer's membership and the job's flags.
 */
export async function estimateDocument(
  db: DbOrTx,
  bundle: EstimateBundle,
  now: Date,
): Promise<{ document: EstimateDocument; sealVerified: boolean | null }> {
  if (bundle.estimate.locked) {
    const snapshot = asSnapshot(bundle.estimate.snapshot);
    if (snapshot)
      return {
        document: snapshot,
        sealVerified: snapshotSha256(snapshot) === bundle.estimate.snapshotSha256,
      };
  }
  const settings = await getSettings(db);
  const membership = await getPricingMembership(
    db,
    bundle.customer.id,
    serviceDateFor(bundle.job, now),
  );
  const ctx = previewContext(bundle, membership, now);
  const pricing = priceOptions(bundle, ctx, settings);
  return { document: buildEstimateDocument(bundle, ctx, pricing, settings), sealVerified: null };
}

export async function getEstimateDto(
  db: DbOrTx,
  id: string,
  scope: EstimateScope,
  now = new Date(),
): Promise<EstimateDto> {
  const bundle = await loadEstimateBundle(db, id, scope);
  return bundleToDto(db, bundle, scope, now);
}

async function bundleToDto(
  db: DbOrTx,
  bundle: EstimateBundle,
  scope: EstimateScope,
  now: Date,
): Promise<EstimateDto> {
  const { document, sealVerified } = await estimateDocument(db, bundle, now);
  return toEstimateDto(bundle, document, {
    includeCosts: scope.kind === 'staff' && scope.includeCosts,
    includeInternal: scope.kind === 'staff',
    callerMaySign: scope.kind === 'staff' || scope.canApprove,
    now,
    sealVerified,
  });
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

type ListQuery = z.output<typeof estimateListQuerySchema>;

function statusCondition(status: EstimateStatus, now: Date): SQL {
  if (status === 'expired') {
    return or(
      eq(estimates.status, 'expired'),
      and(inArray(estimates.status, ['sent', 'viewed']), lte(estimates.validUntil, now)),
    )!;
  }
  if (status === 'sent' || status === 'viewed') {
    return and(
      eq(estimates.status, status),
      or(isNull(estimates.validUntil), gt(estimates.validUntil, now)),
    )!;
  }
  return eq(estimates.status, status);
}

export async function listEstimates(
  db: DbOrTx,
  query: ListQuery,
  scope: EstimateScope,
  now = new Date(),
): Promise<Page<EstimateSummaryDto>> {
  const conditions: SQL[] = [];
  if (scope.kind === 'portal') {
    conditions.push(eq(estimates.customerId, scope.customerId));
    conditions.push(sql`${estimates.status} not in ('draft', 'void')`);
  } else if (isTechnician(scope)) {
    conditions.push(
      inArray(
        estimates.jobId,
        db
          .select({ id: jobAssignments.jobId })
          .from(jobAssignments)
          .where(eq(jobAssignments.staffUserId, scope.staffId)),
      ),
    );
  }
  if (query.status?.length)
    conditions.push(or(...query.status.map((s) => statusCondition(s, now)))!);
  if (query.customerId) conditions.push(eq(estimates.customerId, query.customerId));
  if (query.jobId) conditions.push(eq(estimates.jobId, query.jobId));
  if (query.q) {
    const numberMatch = /^(?:e-?)?(\d{1,9})$/i.exec(query.q);
    const pattern = likePattern(query.q);
    const textMatch = [ilike(estimates.title, pattern)];
    if (scope.kind === 'staff') textMatch.push(ilike(customers.displayName, pattern));
    conditions.push(
      or(...textMatch, ...(numberMatch ? [eq(estimates.number, Number(numberMatch[1]))] : []))!,
    );
  }
  if (query.cursor && /^\d{1,9}$/.test(query.cursor))
    conditions.push(lt(estimates.number, Number(query.cursor)));

  const rows = await db
    .select({ estimate: estimates, customerName: customers.displayName, jobNumber: jobs.number })
    .from(estimates)
    .innerJoin(customers, eq(customers.id, estimates.customerId))
    .leftJoin(jobs, eq(jobs.id, estimates.jobId))
    .where(and(...conditions))
    .orderBy(desc(estimates.number))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);

  const subtotals = new Map<string, number[]>();
  if (page.length) {
    const amount = sql`round(${estimateLines.quantity} * ${estimateLines.unitPriceCents})`;
    const sums = await db
      .select({
        estimateId: estimateOptions.estimateId,
        subtotal:
          sql<number>`coalesce(sum(case when ${estimateLines.kind} = 'discount' then -${amount} else ${amount} end), 0)::int`.mapWith(
            Number,
          ),
      })
      .from(estimateOptions)
      .leftJoin(estimateLines, eq(estimateLines.optionId, estimateOptions.id))
      .where(
        inArray(
          estimateOptions.estimateId,
          page.map((r) => r.estimate.id),
        ),
      )
      .groupBy(estimateOptions.estimateId, estimateOptions.id);
    for (const s of sums)
      subtotals.set(s.estimateId, [...(subtotals.get(s.estimateId) ?? []), s.subtotal]);
  }

  // What each option costs as the estimate itself shows it: the same document (and pricing) as the
  // detail, so a list never shows a different amount than the estimate it opens. A signed estimate
  // gives its sealed copy. If one cannot be priced, the list falls back to the labelled subtotal.
  const totals = new Map<string, number[] | null>();
  for (const r of page) {
    try {
      const { document } = await estimateDocument(
        db,
        await loadEstimateBundle(db, r.estimate.id, scope),
        now,
      );
      totals.set(
        r.estimate.id,
        document.options.map((o) => o.pricing.totalCents),
      );
    } catch {
      totals.set(r.estimate.id, null);
    }
  }

  const items = page.map((r) => {
    const snapshot = r.estimate.locked ? asSnapshot(r.estimate.snapshot) : null;
    const chosen = snapshot?.options.find((o) => o.id === snapshot.chosenOptionId);
    const row: EstimateSummaryRow = {
      estimate: r.estimate,
      customerName: r.customerName,
      jobNumber: r.jobNumber,
      optionSubtotals: subtotals.get(r.estimate.id) ?? [],
      optionTotals: totals.get(r.estimate.id) ?? null,
      approvedTotalCents: chosen?.pricing.totalCents ?? null,
    };
    return toEstimateSummaryDto(row, now);
  });
  const last = page[page.length - 1];
  return {
    items,
    nextCursor: rows.length > query.limit && last ? String(last.estimate.number) : null,
  };
}

// ---------------------------------------------------------------------------
// Create and edit (drafts)
// ---------------------------------------------------------------------------

function assertDraft(estimate: EstimateRow): void {
  if (estimate.locked) throw conflict('This estimate is signed and sealed. It cannot be changed.');
  if (estimate.status !== 'draft')
    throw conflict('Only draft estimates can be changed. Duplicate it to make a new version.');
}

function defaultOptionName(language: Language, index: number): string {
  return language === 'es' ? `Opción ${index}` : `Option ${index}`;
}

type CreateInput = z.output<typeof createEstimateSchema>;

export async function createEstimate(
  db: DbOrTx,
  input: CreateInput,
  staff: { id: string; role: StaffRole },
): Promise<string> {
  return db.transaction(async (tx) => {
    let customerId = input.customerId;
    let propertyId = input.propertyId;
    let jobId: string | null = null;
    if (input.jobId) {
      const [job] = await tx.select().from(jobs).where(eq(jobs.id, input.jobId));
      if (!job || (staff.role === 'technician' && !(await isAssignedToJob(tx, staff.id, job.id)))) {
        throw badRequest('Some fields are not valid', { jobId: ['Job not found'] });
      }
      if (customerId && customerId !== job.customerId)
        throw badRequest('Some fields are not valid', {
          customerId: ['This job belongs to another customer'],
        });
      customerId = job.customerId;
      propertyId = propertyId ?? job.propertyId;
      jobId = job.id;
    } else if (staff.role === 'technician') {
      throw badRequest('Some fields are not valid', { jobId: ['Choose one of your jobs'] });
    }
    if (!customerId || !propertyId)
      throw badRequest('Some fields are not valid', { customerId: ['Choose a customer'] });

    const [customer] = await tx.select().from(customers).where(eq(customers.id, customerId));
    if (!customer)
      throw badRequest('Some fields are not valid', { customerId: ['Customer not found'] });
    if (customer.status === 'archived') throw conflict('This customer is archived');
    await assertPropertyOf(tx, customerId, propertyId);

    const [estimate] = await tx
      .insert(estimates)
      .values({
        customerId,
        propertyId,
        jobId,
        title: input.title,
        message: input.message ?? null,
        internalNotes: input.internalNotes ?? null,
        createdById: staff.id,
      })
      .returning({ id: estimates.id });
    const options = input.options ?? [{ name: defaultOptionName(customer.language, 1) }];
    let recommendedTaken = false;
    await tx.insert(estimateOptions).values(
      options.map((o, index) => {
        const recommended = Boolean(o.recommended) && !recommendedTaken;
        if (recommended) recommendedTaken = true;
        return {
          estimateId: estimate!.id,
          name: o.name,
          description: o.description ?? null,
          recommended,
          sortOrder: index,
        };
      }),
    );
    return estimate!.id;
  });
}

async function assertPropertyOf(db: DbOrTx, customerId: string, propertyId: string): Promise<void> {
  const [property] = await db
    .select({ id: properties.id, archivedAt: properties.archivedAt })
    .from(properties)
    .where(and(eq(properties.id, propertyId), eq(properties.customerId, customerId)));
  if (!property)
    throw badRequest('Some fields are not valid', {
      propertyId: ["This address isn't one of the customer's"],
    });
  if (property.archivedAt)
    throw badRequest('Some fields are not valid', { propertyId: ['This address is archived'] });
}

/** Locks the estimate for a write and checks the caller can reach it. */
async function lockForWrite(tx: DbOrTx, id: string, scope: EstimateScope): Promise<EstimateRow> {
  const estimate = await selectEstimate(tx, id, true);
  if (!estimate) throw notFound('Estimate');
  await assertInScope(tx, estimate, scope);
  return estimate;
}

type UpdateInput = z.output<typeof updateEstimateSchema>;

/** Fields that may change after the estimate leaves draft (neither is part of the sealed copy). */
const ANYTIME_FIELDS = new Set(['internalNotes', 'jobId']);

/** Drafts only, except internal notes and linking the job, which the office can do at any time. */
export async function updateEstimate(
  db: DbOrTx,
  id: string,
  scope: EstimateScope,
  input: UpdateInput,
): Promise<void> {
  await db.transaction(async (tx) => {
    const estimate = await lockForWrite(tx, id, scope);
    if (!Object.keys(input).every((k) => ANYTIME_FIELDS.has(k))) assertDraft(estimate);
    if (input.propertyId) await assertPropertyOf(tx, estimate.customerId, input.propertyId);
    const patch: Partial<typeof estimates.$inferInsert> = {};
    if (input.jobId !== undefined && input.jobId !== estimate.jobId) {
      if (isTechnician(scope)) throw forbidden('Ask the office to link the estimate to a job');
      if (estimate.jobId) throw conflict('This estimate already belongs to a job');
      if (estimate.status === 'void') throw conflict('This estimate is void');
      const [job] = await tx
        .select({ id: jobs.id, customerId: jobs.customerId })
        .from(jobs)
        .where(eq(jobs.id, input.jobId));
      if (!job || job.customerId !== estimate.customerId) {
        throw badRequest('Some fields are not valid', {
          jobId: ["Choose one of this customer's jobs"],
        });
      }
      patch.jobId = job.id;
    }
    if (input.title !== undefined) patch.title = input.title;
    if (input.message !== undefined) patch.message = input.message;
    if (input.internalNotes !== undefined) patch.internalNotes = input.internalNotes;
    if (input.propertyId !== undefined) patch.propertyId = input.propertyId;
    await tx.update(estimates).set(patch).where(eq(estimates.id, id));
  });
}

async function optionOf(tx: DbOrTx, estimateId: string, optionId: string) {
  const [option] = await tx
    .select()
    .from(estimateOptions)
    .where(and(eq(estimateOptions.id, optionId), eq(estimateOptions.estimateId, estimateId)));
  if (!option) throw notFound('Option');
  return option;
}

async function nextOptionSort(tx: DbOrTx, estimateId: string): Promise<number> {
  const [row] = await tx
    .select({ value: max(estimateOptions.sortOrder) })
    .from(estimateOptions)
    .where(eq(estimateOptions.estimateId, estimateId));
  return (row?.value ?? -1) + 1;
}

async function clearRecommended(tx: DbOrTx, estimateId: string): Promise<void> {
  await tx
    .update(estimateOptions)
    .set({ recommended: false })
    .where(and(eq(estimateOptions.estimateId, estimateId), eq(estimateOptions.recommended, true)));
}

type OptionInput = z.output<typeof createEstimateOptionSchema>;
type OptionPatch = z.output<typeof updateEstimateOptionSchema>;

export async function addOption(
  db: DbOrTx,
  estimateId: string,
  scope: EstimateScope,
  input: OptionInput,
): Promise<string> {
  return db.transaction(async (tx) => {
    assertDraft(await lockForWrite(tx, estimateId, scope));
    if (input.recommended) await clearRecommended(tx, estimateId);
    const [row] = await tx
      .insert(estimateOptions)
      .values({
        estimateId,
        name: input.name,
        description: input.description ?? null,
        recommended: Boolean(input.recommended),
        sortOrder: await nextOptionSort(tx, estimateId),
      })
      .returning({ id: estimateOptions.id });
    return row!.id;
  });
}

export async function updateOption(
  db: DbOrTx,
  estimateId: string,
  optionId: string,
  scope: EstimateScope,
  input: OptionPatch,
): Promise<void> {
  await db.transaction(async (tx) => {
    assertDraft(await lockForWrite(tx, estimateId, scope));
    await optionOf(tx, estimateId, optionId);
    if (input.recommended) await clearRecommended(tx, estimateId);
    const patch: Partial<typeof estimateOptions.$inferInsert> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.description !== undefined) patch.description = input.description;
    if (input.recommended !== undefined) patch.recommended = input.recommended;
    await tx.update(estimateOptions).set(patch).where(eq(estimateOptions.id, optionId));
  });
}

export async function recommendOption(
  db: DbOrTx,
  estimateId: string,
  optionId: string,
  scope: EstimateScope,
): Promise<void> {
  await updateOption(db, estimateId, optionId, scope, { recommended: true });
}

export async function deleteOption(
  db: DbOrTx,
  estimateId: string,
  optionId: string,
  scope: EstimateScope,
): Promise<void> {
  await db.transaction(async (tx) => {
    assertDraft(await lockForWrite(tx, estimateId, scope));
    await optionOf(tx, estimateId, optionId);
    const [{ count } = { count: 0 }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(estimateOptions)
      .where(eq(estimateOptions.estimateId, estimateId));
    if (count <= 1) throw conflict('An estimate needs at least one option');
    await tx.delete(estimateOptions).where(eq(estimateOptions.id, optionId));
  });
}

export async function duplicateOption(
  db: DbOrTx,
  estimateId: string,
  optionId: string,
  scope: EstimateScope,
): Promise<string> {
  return db.transaction(async (tx) => {
    const estimate = await lockForWrite(tx, estimateId, scope);
    assertDraft(estimate);
    const option = await optionOf(tx, estimateId, optionId);
    const [customer] = await tx
      .select({ language: customers.language })
      .from(customers)
      .where(eq(customers.id, estimate.customerId));
    const suffix = customer?.language === 'es' ? ' (copia)' : ' (copy)';
    const [copy] = await tx
      .insert(estimateOptions)
      .values({
        estimateId,
        name: `${option.name}${suffix}`.slice(0, 120),
        description: option.description,
        recommended: false,
        sortOrder: await nextOptionSort(tx, estimateId),
      })
      .returning({ id: estimateOptions.id });
    const lines = await tx.select().from(estimateLines).where(eq(estimateLines.optionId, optionId));
    if (lines.length) {
      await tx.insert(estimateLines).values(
        lines.map((l) => ({
          optionId: copy!.id,
          priceBookItemId: l.priceBookItemId,
          kind: l.kind,
          description: l.description,
          quantity: l.quantity,
          unitPriceCents: l.unitPriceCents,
          unitCostCents: l.unitCostCents,
          taxable: l.taxable,
          memberDiscountEligible: l.memberDiscountEligible,
          sortOrder: l.sortOrder,
        })),
      );
    }
    return copy!.id;
  });
}

function assertSameSet(given: string[], existing: string[], what: string): void {
  const a = [...new Set(given)].sort();
  const b = [...existing].sort();
  if (a.length !== given.length || a.length !== b.length || a.some((v, i) => v !== b[i])) {
    throw badRequest('Some fields are not valid', { ids: [`List every ${what} exactly once`] });
  }
}

export async function reorderOptions(
  db: DbOrTx,
  estimateId: string,
  scope: EstimateScope,
  ids: string[],
): Promise<void> {
  await db.transaction(async (tx) => {
    assertDraft(await lockForWrite(tx, estimateId, scope));
    const existing = await tx
      .select({ id: estimateOptions.id })
      .from(estimateOptions)
      .where(eq(estimateOptions.estimateId, estimateId));
    assertSameSet(
      ids,
      existing.map((o) => o.id),
      'option',
    );
    for (const [index, id] of ids.entries()) {
      await tx.update(estimateOptions).set({ sortOrder: index }).where(eq(estimateOptions.id, id));
    }
  });
}

type LineInput = z.output<typeof createEstimateLineSchema>;
type LinePatch = z.output<typeof updateEstimateLineSchema>;

/** "Compressor Replacement (quote on site)" -> "Compressor Replacement": the customer never sees the catalog hint. */
export function lineDescriptionFromItemName(name: string): string {
  return (
    name
      .replace(
        /\s*\((?:quote on site|cotizar en sitio|precio en sitio|cotización en sitio)\)\s*$/i,
        '',
      )
      .trim() || name
  );
}

/**
 * Adds a line. `request` attributes the audit entries written when a price
 * book price is overridden or a discount is added (the office reviews those).
 */
export async function addLine(
  db: DbOrTx,
  estimateId: string,
  optionId: string,
  scope: EstimateScope,
  input: LineInput,
  request: FastifyRequest | null = null,
): Promise<string> {
  const canSetCost = scope.kind === 'staff' && scope.includeCosts;
  return db.transaction(async (tx) => {
    const estimate = await lockForWrite(tx, estimateId, scope);
    assertDraft(estimate);
    await optionOf(tx, estimateId, optionId);
    const [sort] = await tx
      .select({ value: max(estimateLines.sortOrder) })
      .from(estimateLines)
      .where(eq(estimateLines.optionId, optionId));
    const sortOrder = (sort?.value ?? -1) + 1;

    let values: typeof estimateLines.$inferInsert;
    if (input.priceBookItemId) {
      const [item] = await tx
        .select()
        .from(priceBookItems)
        .where(eq(priceBookItems.id, input.priceBookItemId));
      if (!item)
        throw badRequest('Some fields are not valid', {
          priceBookItemId: ['Price book item not found'],
        });
      if (!item.active) throw conflict('This price book item is no longer active');
      if (NOT_ESTIMATE_CATEGORIES.has(item.category)) {
        throw conflict(
          item.category === 'diagnostic'
            ? 'The diagnostic fee is added to the invoice automatically when it applies'
            : 'Memberships are started from the customer’s Memberships section, not on an estimate',
        );
      }
      const [customer] = await tx
        .select({ language: customers.language })
        .from(customers)
        .where(eq(customers.id, estimate.customerId));
      const name = lineDescriptionFromItemName(
        customer?.language === 'es' && item.nameEs ? item.nameEs : item.name,
      );
      values = {
        optionId,
        priceBookItemId: item.id,
        kind: input.kind ?? lineKindForItem(item),
        description: input.description ?? name,
        quantity: input.quantity,
        unitPriceCents: input.unitPriceCents ?? item.unitPriceCents,
        unitCostCents:
          canSetCost && input.unitCostCents !== undefined
            ? input.unitCostCents
            : item.unitCostCents,
        taxable: input.taxable ?? item.taxable,
        memberDiscountEligible: input.memberDiscountEligible ?? item.memberDiscountEligible,
        sortOrder,
      };
    } else {
      const kind = input.kind as ManualLineKind;
      values = {
        optionId,
        priceBookItemId: null,
        kind,
        description: input.description!,
        quantity: input.quantity,
        unitPriceCents: input.unitPriceCents!,
        unitCostCents: canSetCost ? (input.unitCostCents ?? null) : null,
        taxable: input.taxable ?? false,
        memberDiscountEligible:
          input.memberDiscountEligible ?? !(kind === 'discount' || kind === 'fee'),
        sortOrder,
      };
    }
    const [row] = await tx.insert(estimateLines).values(values).returning({ id: estimateLines.id });
    const lineId = row!.id;
    // Who priced what: overrides of the price book and discounts are visible to the office later.
    if (input.priceBookItemId && input.unitPriceCents !== undefined) {
      const [item] = await tx
        .select({ code: priceBookItems.code, unitPriceCents: priceBookItems.unitPriceCents })
        .from(priceBookItems)
        .where(eq(priceBookItems.id, input.priceBookItemId));
      if (item && item.unitPriceCents !== input.unitPriceCents) {
        await audit(tx, request, {
          action: 'estimate.line_price_overridden',
          entityType: 'estimate',
          entityId: estimateId,
          metadata: {
            lineId,
            optionId,
            priceBookItemId: input.priceBookItemId,
            itemCode: item.code,
            description: values.description,
            quantity: values.quantity,
            listPriceCents: item.unitPriceCents,
            unitPriceCents: input.unitPriceCents,
          },
        });
      }
    }
    if (values.kind === 'discount') {
      await audit(tx, request, {
        action: 'estimate.discount_added',
        entityType: 'estimate',
        entityId: estimateId,
        metadata: {
          lineId,
          optionId,
          description: values.description,
          quantity: values.quantity,
          unitPriceCents: values.unitPriceCents,
          amountCents: Math.round(Number(values.quantity) * values.unitPriceCents),
        },
      });
    }
    return lineId;
  });
}

async function lineOf(tx: DbOrTx, estimateId: string, lineId: string) {
  const [row] = await tx
    .select({ line: estimateLines })
    .from(estimateLines)
    .innerJoin(estimateOptions, eq(estimateOptions.id, estimateLines.optionId))
    .where(and(eq(estimateLines.id, lineId), eq(estimateOptions.estimateId, estimateId)));
  if (!row) throw notFound('Line');
  return row.line;
}

export async function updateLine(
  db: DbOrTx,
  estimateId: string,
  lineId: string,
  scope: EstimateScope,
  input: LinePatch,
  request: FastifyRequest | null = null,
): Promise<void> {
  const canSetCost = scope.kind === 'staff' && scope.includeCosts;
  await db.transaction(async (tx) => {
    assertDraft(await lockForWrite(tx, estimateId, scope));
    const line = await lineOf(tx, estimateId, lineId);
    const patch: Partial<typeof estimateLines.$inferInsert> = {};
    if (input.kind !== undefined) patch.kind = input.kind;
    if (input.description !== undefined) patch.description = input.description;
    if (input.quantity !== undefined) patch.quantity = input.quantity;
    if (input.unitPriceCents !== undefined) patch.unitPriceCents = input.unitPriceCents;
    if (input.unitCostCents !== undefined && canSetCost) patch.unitCostCents = input.unitCostCents;
    if (input.taxable !== undefined) patch.taxable = input.taxable;
    if (input.memberDiscountEligible !== undefined)
      patch.memberDiscountEligible = input.memberDiscountEligible;
    if (Object.keys(patch).length)
      await tx.update(estimateLines).set(patch).where(eq(estimateLines.id, lineId));
    const kind = input.kind ?? line.kind;
    const priceChanged =
      input.unitPriceCents !== undefined && input.unitPriceCents !== line.unitPriceCents;
    const becameDiscount = kind === 'discount' && line.kind !== 'discount';
    if (priceChanged || becameDiscount) {
      const [item] = line.priceBookItemId
        ? await tx
            .select({ code: priceBookItems.code, unitPriceCents: priceBookItems.unitPriceCents })
            .from(priceBookItems)
            .where(eq(priceBookItems.id, line.priceBookItemId))
        : [];
      await audit(tx, request, {
        action: kind === 'discount' ? 'estimate.discount_changed' : 'estimate.line_price_changed',
        entityType: 'estimate',
        entityId: estimateId,
        metadata: {
          lineId,
          optionId: line.optionId,
          kind,
          priceBookItemId: line.priceBookItemId,
          itemCode: item?.code ?? null,
          listPriceCents: item?.unitPriceCents ?? null,
          description: input.description ?? line.description,
          quantity: input.quantity ?? line.quantity,
          fromUnitPriceCents: line.unitPriceCents,
          toUnitPriceCents: input.unitPriceCents ?? line.unitPriceCents,
        },
      });
    }
  });
}

/**
 * Lines added from a "quote on site" item (price $0 in the price book) must
 * carry a real price before the estimate goes to the customer: refuses with
 * `unpriced_lines` (409) otherwise. Manual $0 lines ("included") are fine.
 */
export async function assertLinesPriced(
  tx: DbOrTx,
  estimateId: string,
  when: 'sending' | 'signing',
): Promise<void> {
  const unpriced = await tx
    .select({ description: estimateLines.description })
    .from(estimateLines)
    .innerJoin(estimateOptions, eq(estimateOptions.id, estimateLines.optionId))
    .innerJoin(priceBookItems, eq(priceBookItems.id, estimateLines.priceBookItemId))
    .where(
      and(
        eq(estimateOptions.estimateId, estimateId),
        eq(priceBookItems.unitPriceCents, 0),
        eq(estimateLines.unitPriceCents, 0),
        sql`${estimateLines.kind} <> 'discount'`,
      ),
    )
    .limit(1);
  if (unpriced.length) {
    throw new AppError(
      409,
      'unpriced_lines',
      when === 'sending'
        ? 'Price the quote-on-site items before sending the estimate'
        : 'Price the quote-on-site items before the customer signs',
    );
  }
}

export async function deleteLine(
  db: DbOrTx,
  estimateId: string,
  lineId: string,
  scope: EstimateScope,
): Promise<void> {
  await db.transaction(async (tx) => {
    assertDraft(await lockForWrite(tx, estimateId, scope));
    await lineOf(tx, estimateId, lineId);
    await tx.delete(estimateLines).where(eq(estimateLines.id, lineId));
  });
}

export async function reorderLines(
  db: DbOrTx,
  estimateId: string,
  optionId: string,
  scope: EstimateScope,
  ids: string[],
): Promise<void> {
  await db.transaction(async (tx) => {
    assertDraft(await lockForWrite(tx, estimateId, scope));
    await optionOf(tx, estimateId, optionId);
    const existing = await tx
      .select({ id: estimateLines.id })
      .from(estimateLines)
      .where(eq(estimateLines.optionId, optionId));
    assertSameSet(
      ids,
      existing.map((l) => l.id),
      'line',
    );
    for (const [index, id] of ids.entries()) {
      await tx.update(estimateLines).set({ sortOrder: index }).where(eq(estimateLines.id, id));
    }
  });
}

/** A new draft with the same customer, job, options and lines (e.g. to revise an expired or signed one). */
export async function duplicateEstimate(
  db: DbOrTx,
  id: string,
  scope: Extract<EstimateScope, { kind: 'staff' }>,
): Promise<string> {
  return db.transaction(async (tx) => {
    const bundle = await loadEstimateBundle(tx, id, scope);
    const { estimate } = bundle;
    const [copy] = await tx
      .insert(estimates)
      .values({
        customerId: estimate.customerId,
        propertyId: estimate.propertyId,
        jobId: estimate.jobId,
        title: estimate.title,
        message: estimate.message,
        internalNotes: estimate.internalNotes,
        createdById: scope.staffId,
      })
      .returning({ id: estimates.id });
    for (const option of bundle.options) {
      const [newOption] = await tx
        .insert(estimateOptions)
        .values({
          estimateId: copy!.id,
          name: option.name,
          description: option.description,
          recommended: option.recommended,
          sortOrder: option.sortOrder,
        })
        .returning({ id: estimateOptions.id });
      if (option.lines.length) {
        await tx.insert(estimateLines).values(
          option.lines.map((l) => ({
            optionId: newOption!.id,
            priceBookItemId: l.priceBookItemId,
            kind: l.kind,
            description: l.description,
            quantity: l.quantity,
            unitPriceCents: l.unitPriceCents,
            unitCostCents: l.unitCostCents,
            taxable: l.taxable,
            memberDiscountEligible: l.memberDiscountEligible,
            sortOrder: l.sortOrder,
          })),
        );
      }
    }
    return copy!.id;
  });
}

// ---------------------------------------------------------------------------
// Status changes
// ---------------------------------------------------------------------------

function formatLocalDate(d: Date, language: Language, timeZone: string): string {
  return new Intl.DateTimeFormat(language === 'es' ? 'es-US' : 'en-US', {
    timeZone,
    dateStyle: 'long',
  }).format(d);
}

/**
 * Sends the estimate to the customer (estimate_sent with a link to the client
 * app). From draft it starts the validity period; sending again only re-sends
 * the message.
 */
export async function sendEstimate(
  db: DbOrTx,
  id: string,
  scope: EstimateScope,
  now = new Date(),
): Promise<{ resent: boolean }> {
  return db.transaction(async (tx) => {
    const estimate = await lockForWrite(tx, id, scope);
    if (estimate.locked || estimate.status === 'approved')
      throw conflict('This estimate is already signed');
    const status =
      estimate.status === 'sent' || estimate.status === 'viewed' ? estimate.status : null;
    if (estimate.status !== 'draft' && !status) {
      throw conflict(
        estimate.status === 'expired'
          ? 'This estimate expired. Duplicate it to send a new one.'
          : `A ${estimate.status} estimate can't be sent. Duplicate it to send a new one.`,
      );
    }
    if (status && estimate.validUntil && estimate.validUntil.getTime() <= now.getTime()) {
      throw conflict('This estimate expired. Duplicate it to send a new one.');
    }
    const options = await tx
      .select()
      .from(estimateOptions)
      .where(eq(estimateOptions.estimateId, id));
    const lineCounts = await tx
      .select({ optionId: estimateLines.optionId, count: sql<number>`count(*)::int` })
      .from(estimateLines)
      .where(
        inArray(
          estimateLines.optionId,
          options.map((o) => o.id),
        ),
      )
      .groupBy(estimateLines.optionId);
    const empty = options.find((o) => !lineCounts.some((c) => c.optionId === o.id && c.count > 0));
    if (empty) throw conflict(`Add at least one item to "${empty.name}" before sending`);
    await assertLinesPriced(tx, id, 'sending');

    const settings = await getSettings(tx);
    let validUntil = estimate.validUntil;
    if (estimate.status === 'draft') {
      validUntil = new Date(now.getTime() + settings.estimateValidityDays * DAY_MS);
      await tx
        .update(estimates)
        .set({ status: 'sent', sentAt: now, validUntil })
        .where(eq(estimates.id, id));
    }
    // The price the customer will see in the app: one total, or the range across options.
    const bundle = await loadEstimateBundle(tx, id, scope);
    const { document } = await estimateDocument(tx, bundle, now);
    const language = bundle.customer.language;
    const totals = document.options.map((o) => o.pricing.totalCents);
    const low = Math.min(...totals);
    const high = Math.max(...totals);
    await notify(tx, {
      key: 'estimate_sent',
      customerId: estimate.customerId,
      vars: {
        customerName: bundle.customer.firstName || bundle.customer.displayName,
        estimateNumber: estimateNumberLabel(estimate.number),
        title: estimate.title,
        amount:
          low === high
            ? formatMoney(low, language)
            : `${formatMoney(low, language)} – ${formatMoney(high, language)}`,
        validUntil: validUntil ? formatLocalDate(validUntil, language, settings.timezone) : '',
        link: estimateLink(id),
      },
      related: { type: 'estimate', id },
    });
    return { resent: estimate.status !== 'draft' };
  });
}

export async function voidEstimate(
  db: DbOrTx,
  id: string,
  scope: EstimateScope,
  reason: string | null,
): Promise<void> {
  await db.transaction(async (tx) => {
    const estimate = await lockForWrite(tx, id, scope);
    if (estimate.locked || estimate.status === 'approved')
      throw conflict('A signed estimate cannot be voided');
    if (estimate.status === 'void') throw conflict('This estimate is already void');
    await tx
      .update(estimates)
      .set({ status: 'void', voidedAt: new Date(), voidReason: reason })
      .where(eq(estimates.id, id));
  });
}

/** The customer said no (in the client app, or to the technician / office). */
export async function declineEstimate(
  db: DbOrTx,
  id: string,
  scope: EstimateScope,
  reason: string | null,
  now = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    const estimate = await lockForWrite(tx, id, scope);
    if (estimate.locked || estimate.status === 'approved')
      throw conflict('This estimate is already signed');
    const open =
      estimate.status === 'sent' ||
      estimate.status === 'viewed' ||
      (scope.kind === 'staff' && estimate.status === 'draft');
    if (!open) throw conflict(`A ${estimate.status} estimate can't be declined`);
    if (
      estimate.status !== 'draft' &&
      estimate.validUntil &&
      estimate.validUntil.getTime() <= now.getTime()
    )
      throw conflict('This estimate has expired');
    await tx
      .update(estimates)
      .set({ status: 'declined', declinedAt: now, declineReason: reason })
      .where(eq(estimates.id, id));
  });
}

/** First time the customer opens it in the client app. */
export async function markEstimateViewed(db: DbOrTx, id: string, now = new Date()): Promise<void> {
  await db
    .update(estimates)
    .set({
      viewedAt: now,
      status: sql`case when ${estimates.status} = 'sent' then 'viewed'::estimate_status else ${estimates.status} end`,
    })
    .where(and(eq(estimates.id, id), isNull(estimates.viewedAt)));
}

/** Worker task: marks sent estimates past validUntil as expired. Returns how many changed. */
export async function expireEstimates(db: DbOrTx, now: Date = new Date()): Promise<number> {
  const rows = await db
    .update(estimates)
    .set({ status: 'expired' })
    .where(
      and(
        inArray(estimates.status, ['sent', 'viewed']),
        lte(estimates.validUntil, now),
        eq(estimates.locked, false),
      ),
    )
    .returning({ id: estimates.id });
  return rows.length;
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

/** Data for the printable estimate: the sealed copy when signed, else the live preview. */
export function estimatePdfData(
  document: EstimateDocument,
  status: EstimateStatus,
  approvedOptionId: string | null,
  language: Language,
  timezone: string,
  signature: EstimatePdfData['signature'],
): EstimatePdfData {
  const p = document.property;
  return {
    language,
    timezone,
    number: estimateNumberLabel(document.estimate.number),
    title: document.estimate.title,
    message: document.estimate.message,
    status,
    date: new Date(document.estimate.sentAt ?? document.estimate.createdAt),
    validUntil: document.estimate.validUntil ? new Date(document.estimate.validUntil) : null,
    customer: {
      name: document.customer.displayName,
      companyName: document.customer.companyName,
      phone: document.customer.phone ? formatPhone(document.customer.phone) : null,
      email: document.customer.email,
    },
    serviceAddress: [
      ...(p.label ? [p.label] : []),
      p.line2 ? `${p.line1}, ${p.line2}` : p.line1,
      `${p.city}, ${p.state} ${p.zip}`,
    ],
    jobNumber: document.job ? `J-${document.job.number}` : null,
    options: [...document.options]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((o) => ({
        name: o.name,
        description: o.description,
        recommended: o.recommended,
        approved: approvedOptionId === o.id,
        lines: [
          ...[...o.lines]
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((l) => ({
              kind: l.kind,
              description: l.description,
              quantity: l.quantity,
              unitPriceCents: l.unitPriceCents,
              amountCents: l.amountCents,
              automatic: false,
            })),
          ...o.pricing.automaticLines.map((l) => ({
            kind: l.kind,
            description: l.description,
            quantity: 1,
            unitPriceCents: Math.abs(l.amountCents),
            amountCents: l.amountCents,
            automatic: true,
          })),
        ],
        totals: {
          itemsCents: o.pricing.itemsCents,
          feesCents: o.pricing.feesCents,
          discountCents: o.pricing.discountCents,
          taxCents: o.pricing.taxCents,
          taxRateBps: document.taxRateBps,
          totalCents: o.pricing.totalCents,
        },
        appliedRules: o.pricing.appliedRules,
      })),
    terms: language === 'es' ? document.terms.es : document.terms.en,
    signature,
  };
}

function formatPhone(e164: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}

export async function renderEstimatePdfFor(
  db: DbOrTx,
  storage: Storage,
  id: string,
  scope: EstimateScope,
  language: Language | undefined,
  now = new Date(),
): Promise<{ pdf: Buffer; filename: string }> {
  const bundle = await loadEstimateBundle(db, id, scope);
  const { document } = await estimateDocument(db, bundle, now);
  const settings = await getSettings(db);
  const { estimate } = bundle;
  let signature: EstimatePdfData['signature'] = null;
  if (estimate.locked && estimate.signedAt && estimate.snapshotSha256) {
    let png: Buffer | null = null;
    if (estimate.signatureAttachmentId) {
      const [file] = await db
        .select({ storageKey: attachments.storageKey })
        .from(attachments)
        .where(eq(attachments.id, estimate.signatureAttachmentId));
      if (file) png = await storage.get(file.storageKey).catch(() => null);
    }
    signature = {
      signerName: estimate.signedByName ?? '',
      signedAt: estimate.signedAt,
      signedVia: estimate.signedVia === 'client_app' ? 'client_app' : 'technician_device',
      png,
      snapshotSha256: estimate.snapshotSha256,
    };
  }
  const lang = language ?? bundle.customer.language;
  const status: EstimateStatus =
    (estimate.status === 'sent' || estimate.status === 'viewed') &&
    estimate.validUntil &&
    estimate.validUntil <= now
      ? 'expired'
      : estimate.status;
  const pdf = await renderEstimatePdf(
    estimatePdfData(
      document,
      status,
      estimate.approvedOptionId,
      lang,
      settings.timezone,
      signature,
    ),
  );
  return { pdf, filename: `${estimateNumberLabel(estimate.number)}.pdf` };
}
