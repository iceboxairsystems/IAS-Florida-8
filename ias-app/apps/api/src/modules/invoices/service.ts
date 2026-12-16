/**
 * Invoices. Owner: money agent.
 * Cross-module contract (keep these signatures):
 *   createInvoiceForCompletedJob, recalculateInvoicePaymentStatus.
 *
 * Only what the customer signed is invoiced: billable lines come from the
 * sealed snapshot of each signed estimate of the job (the approved option),
 * and the pricing engine adds the diagnostic / after-hours fees and the member
 * discount. Lines are frozen by a database trigger once the invoice leaves draft.
 */
import { and, asc, desc, eq, gte, ilike, inArray, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import type { invoiceListQuerySchema } from '@ias/shared';
import {
  formatMoney,
  invoiceNumberLabel,
  priceInvoice,
  type InvoiceDto,
  type InvoiceOverrides,
  type InvoiceSummaryDto,
  type Language,
  type ManualLineKind,
  type Page,
  type PricingContext,
  type PricingLineInput,
  type PricingResult,
  type StaffRole,
} from '@ias/shared';
import type { z } from 'zod';
import type { DbOrTx } from '../../db/client';
import {
  auditLog,
  customers,
  estimateLines,
  estimates,
  invoiceLines,
  invoices,
  jobAssignments,
  jobs,
  payments,
  properties,
} from '../../db/schema';
import { AppError, conflict, notFound } from '../../lib/errors';
import { getSettings } from '../../lib/settings';
import { renderInvoicePdf } from '../../lib/pdf';
import { asSnapshot, contextToDoc, snapshotSha256 } from '../estimates/document';
import { invoiceLink } from '../estimates/links';
import { likePattern } from '../pricebook/service';
import { getPricingMembership } from '../memberships/service';
import { notify } from '../notifications/service';
import { onInvoiceIssued } from '../payments/service';
import { startOfLocalDay, addDays } from '../reports/dates';
import {
  balanceOf,
  toInvoiceDto,
  toInvoiceSummaryDto,
  type InvoiceBundle,
  type InvoiceRow,
} from './dto';

type JobRow = typeof jobs.$inferSelect;

export type InvoiceScope =
  | { kind: 'staff'; staffId: string; role: StaffRole; includeCosts: boolean }
  | { kind: 'portal'; customerId: string };

// ---------------------------------------------------------------------------
// Pricing a job
// ---------------------------------------------------------------------------

interface JobPricing {
  result: PricingResult;
  context: PricingContext;
  taxRateBps: number;
  estimateIds: string[];
  estimateId: string | null;
  estimateOptionId: string | null;
  /** Per estimate line (ref): price book item and member discount eligibility. */
  lineMeta: Map<string, { priceBookItemId: string | null; memberDiscountEligible: boolean }>;
}

/**
 * Builds the pricing for a job from the sealed copies of its signed estimates
 * and the job's facts (diagnostic visit, after hours, emergency, membership).
 */
async function priceJob(
  tx: DbOrTx,
  job: JobRow,
  overrides: InvoiceOverrides | undefined,
  now: Date,
): Promise<JobPricing> {
  const signed = await tx
    .select()
    .from(estimates)
    .where(
      and(
        eq(estimates.jobId, job.id),
        eq(estimates.status, 'approved'),
        eq(estimates.locked, true),
      ),
    )
    .orderBy(asc(estimates.signedAt), asc(estimates.number));

  const inputs: PricingLineInput[] = [];
  const lineMeta: JobPricing['lineMeta'] = new Map();
  const estimateIds: string[] = [];
  let estimateOptionId: string | null = null;
  for (const estimate of signed) {
    const snapshot = asSnapshot(estimate.snapshot);
    if (!snapshot) continue;
    if (snapshotSha256(snapshot) !== estimate.snapshotSha256) {
      throw conflict(
        `The sealed copy of estimate E-${estimate.number} does not match its seal. Contact the owner.`,
      );
    }
    const option = snapshot.options.find((o) => o.id === snapshot.chosenOptionId);
    if (!option) continue;
    estimateIds.push(estimate.id);
    estimateOptionId ??= option.id;
    // Costs never go into the sealed copy; read them from the (locked) estimate lines.
    const costs = option.lines.length
      ? await tx
          .select({ id: estimateLines.id, unitCostCents: estimateLines.unitCostCents })
          .from(estimateLines)
          .where(
            inArray(
              estimateLines.id,
              option.lines.map((l) => l.id),
            ),
          )
      : [];
    const costById = new Map(costs.map((c) => [c.id, c.unitCostCents]));
    for (const line of [...option.lines].sort((a, b) => a.sortOrder - b.sortOrder)) {
      inputs.push({
        ref: line.id,
        kind: line.kind as ManualLineKind,
        description: line.description,
        quantity: line.quantity,
        unitPriceCents: line.unitPriceCents,
        unitCostCents: costById.get(line.id) ?? null,
        taxable: line.taxable,
        memberDiscountEligible: line.memberDiscountEligible,
      });
      lineMeta.set(line.id, {
        priceBookItemId: line.priceBookItemId,
        memberDiscountEligible: line.memberDiscountEligible,
      });
    }
  }

  const [customer] = await tx
    .select({ type: customers.type })
    .from(customers)
    .where(eq(customers.id, job.customerId));
  if (!customer) throw notFound('Customer');
  const serviceDate = job.startedAt ?? job.completedAt ?? now;
  const context: PricingContext = {
    customerType: customer.type,
    membership: await getPricingMembership(tx, job.customerId, serviceDate),
    diagnosticVisit: job.diagnosticVisit,
    workApprovedAndCompleted: estimateIds.length > 0 && job.status === 'completed',
    afterHours: job.afterHours,
    emergency: job.emergency,
    serviceDate,
    ...(overrides && (overrides.waiveDiagnosticFee || overrides.waiveAfterHoursFee)
      ? { overrides }
      : {}),
  };
  const settings = await getSettings(tx);
  return {
    result: priceInvoice(inputs, context, settings),
    context,
    taxRateBps: settings.salesTaxRateBps,
    estimateIds,
    estimateId: estimateIds[0] ?? null,
    estimateOptionId,
    lineMeta,
  };
}

function pricingContextRecord(pricing: JobPricing, reason: string | null): Record<string, unknown> {
  return {
    ...contextToDoc(pricing.context),
    overrides: pricing.context.overrides ?? null,
    overrideReason: reason,
    estimateIds: pricing.estimateIds,
  };
}

function totalsOf(pricing: JobPricing) {
  const r = pricing.result;
  return {
    itemsCents: r.itemsCents,
    feesCents: r.feesCents,
    discountCents: r.discountCents,
    taxableBaseCents: r.taxableBaseCents,
    taxRateBps: pricing.taxRateBps,
    taxCents: r.taxCents,
    totalCents: r.totalCents,
    costCents: r.costCents,
    appliedRules: r.appliedRules.map((a) =>
      a.amountCents === undefined ? { code: a.code } : { code: a.code, amountCents: a.amountCents },
    ),
  };
}

async function insertLines(tx: DbOrTx, invoiceId: string, pricing: JobPricing): Promise<void> {
  if (!pricing.result.lines.length) return;
  await tx.insert(invoiceLines).values(
    pricing.result.lines.map((line, index) => {
      const meta = line.ref ? pricing.lineMeta.get(line.ref) : undefined;
      return {
        invoiceId,
        priceBookItemId: meta?.priceBookItemId ?? null,
        kind: line.kind,
        description: line.description,
        quantity: line.quantity,
        unitPriceCents: line.unitPriceCents,
        unitCostCents: line.unitCostCents,
        amountCents: line.amountCents,
        taxableAmountCents: line.taxableAmountCents,
        taxable: line.taxable,
        memberDiscountEligible: meta?.memberDiscountEligible ?? false,
        automatic: line.automatic,
        sortOrder: index,
      };
    }),
  );
}

async function auditAs(
  tx: DbOrTx,
  actorStaffId: string | null,
  action: string,
  invoiceId: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  await tx.insert(auditLog).values({
    actorType: actorStaffId ? 'staff' : 'system',
    actorId: actorStaffId,
    action,
    entityType: 'invoice',
    entityId: invoiceId,
    metadata,
  });
}

/**
 * Runs another module's hook inside a savepoint so a failure there can never
 * undo the invoice; the failure is recorded in the audit log instead.
 */
async function isolated(
  tx: DbOrTx,
  invoiceId: string,
  hook: string,
  fn: (sp: DbOrTx) => Promise<void>,
): Promise<void> {
  try {
    await tx.transaction(async (sp) => fn(sp));
  } catch (err) {
    await auditAs(tx, null, 'invoice.hook_failed', invoiceId, {
      hook,
      error: err instanceof Error ? err.message.slice(0, 300) : 'unknown error',
    });
  }
}

function formatLocalDate(d: Date, language: Language, timeZone: string): string {
  return new Intl.DateTimeFormat(language === 'es' ? 'es-US' : 'en-US', {
    timeZone,
    dateStyle: 'long',
  }).format(d);
}

/**
 * Queues invoice_sent with a link to the invoice in the client app. Nothing is
 * sent for an invoice with no balance due: "view and pay $0.00" helps nobody.
 */
async function notifyInvoiceSent(tx: DbOrTx, invoice: InvoiceRow, now: Date): Promise<void> {
  if (balanceOf(invoice) <= 0) return;
  const [customer] = await tx.select().from(customers).where(eq(customers.id, invoice.customerId));
  const language: Language = customer?.language ?? 'en';
  const settings = await getSettings(tx);
  await isolated(tx, invoice.id, 'notify', (sp) =>
    notify(sp, {
      key: 'invoice_sent',
      customerId: invoice.customerId,
      vars: {
        customerName: customer?.firstName || customer?.displayName || '',
        invoiceNumber: invoiceNumberLabel(invoice.number),
        // Amount due now (the whole total on a new invoice).
        amount: formatMoney(balanceOf(invoice), language),
        dueDate: invoice.dueAt ? formatLocalDate(invoice.dueAt, language, settings.timezone) : '',
        link: invoiceLink(invoice.id),
      },
      related: { type: 'invoice', id: invoice.id },
    }),
  );
  await tx.update(invoices).set({ lastSentAt: now }).where(eq(invoices.id, invoice.id));
}

/** draft -> open (due on completion), then autopay hook and invoice_sent. */
async function issueInTx(tx: DbOrTx, invoiceId: string, now: Date): Promise<void> {
  await tx
    .update(invoices)
    .set({ status: 'open', issuedAt: now, dueAt: now })
    .where(and(eq(invoices.id, invoiceId), eq(invoices.status, 'draft')));
  await recalculateInvoicePaymentStatus(tx, invoiceId);
  const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId));
  if (!invoice) return;
  if (balanceOf(invoice) > 0)
    await isolated(tx, invoiceId, 'onInvoiceIssued', (sp) => onInvoiceIssued(sp, invoiceId));
  await notifyInvoiceSent(tx, invoice, now);
}

export interface BuildInvoiceOptions {
  /** Issue right away when the total is above zero. */
  issue: boolean;
  overrides?: InvoiceOverrides;
  overrideReason?: string | null;
  now?: Date;
}

/**
 * Creates the invoice of a completed job (idempotent: an existing invoice that
 * isn't void is returned instead). Returns a null id when nothing is billable.
 */
export async function buildInvoiceForJob(
  db: DbOrTx,
  jobId: string,
  actorStaffId: string | null,
  options: BuildInvoiceOptions,
): Promise<{ invoiceId: string | null; created: boolean }> {
  const now = options.now ?? new Date();
  return db.transaction(async (tx) => {
    // Locking the job serializes concurrent calls for the same job.
    const [job] = await tx.select().from(jobs).where(eq(jobs.id, jobId)).for('update');
    if (!job) throw notFound('Job');
    const [existing] = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.jobId, jobId), ne(invoices.status, 'void')))
      .orderBy(desc(invoices.createdAt))
      .limit(1);
    if (existing) return { invoiceId: existing.id, created: false };
    if (job.status !== 'completed') throw conflict('Complete the job before invoicing it');

    const pricing = await priceJob(tx, job, options.overrides, now);
    if (pricing.result.lines.length === 0) return { invoiceId: null, created: false };

    const [invoice] = await tx
      .insert(invoices)
      .values({
        customerId: job.customerId,
        propertyId: job.propertyId,
        jobId: job.id,
        estimateId: pricing.estimateId,
        estimateOptionId: pricing.estimateOptionId,
        membershipId: job.membershipId,
        status: 'draft',
        ...totalsOf(pricing),
        pricingContext: pricingContextRecord(pricing, options.overrideReason ?? null),
        createdById: actorStaffId,
      })
      .returning({ id: invoices.id });
    const invoiceId = invoice!.id;
    await insertLines(tx, invoiceId, pricing);
    await auditAs(tx, actorStaffId, 'invoice.created', invoiceId, {
      jobId: job.id,
      totalCents: pricing.result.totalCents,
      rules: pricing.result.appliedRules.map((r) => r.code),
      ...(options.overrides
        ? { overrides: options.overrides, reason: options.overrideReason ?? null }
        : {}),
    });
    if (options.issue && pricing.result.totalCents > 0) await issueInTx(tx, invoiceId, now);
    return { invoiceId, created: true };
  });
}

/**
 * Called by the jobs module when a technician completes a job.
 * Builds the invoice automatically from the approved estimate option (if any)
 * plus the automatic fees/discounts from the pricing engine, issues it, and
 * returns its id. Returns null when nothing is billable.
 * Must be idempotent: calling it twice for the same job returns the existing invoice.
 */
export async function createInvoiceForCompletedJob(
  db: DbOrTx,
  jobId: string,
  actorStaffId: string | null,
): Promise<{ invoiceId: string } | null> {
  const { invoiceId } = await buildInvoiceForJob(db, jobId, actorStaffId, { issue: true });
  return invoiceId ? { invoiceId } : null;
}

/**
 * Called by the payments module after any payment change (succeeded, failed,
 * refunded). Recomputes amountPaidCents from the payments table and moves the
 * invoice between open / partially_paid / paid, setting paidAt.
 */
export async function recalculateInvoicePaymentStatus(
  db: DbOrTx,
  invoiceId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [invoice] = await tx
      .select()
      .from(invoices)
      .where(eq(invoices.id, invoiceId))
      .for('update');
    if (!invoice || invoice.status === 'void') return;
    const [sum] = await tx
      .select({
        paid: sql<number>`coalesce(sum(${payments.amountCents} - ${payments.refundedCents}), 0)::int`.mapWith(
          Number,
        ),
        lastPaidAt:
          sql<Date | null>`max(coalesce(${payments.receivedAt}, ${payments.createdAt}))`.mapWith(
            (v: unknown) => (v ? new Date(v as string) : null),
          ),
      })
      .from(payments)
      .where(
        and(eq(payments.invoiceId, invoiceId), inArray(payments.status, ['succeeded', 'refunded'])),
      );
    const amountPaidCents = Math.max(0, sum?.paid ?? 0);
    let status = invoice.status;
    let paidAt = invoice.paidAt;
    if (invoice.status !== 'draft') {
      if (amountPaidCents >= invoice.totalCents) {
        status = 'paid';
        paidAt = invoice.paidAt ?? sum?.lastPaidAt ?? new Date();
      } else {
        status = amountPaidCents > 0 ? 'partially_paid' : 'open';
        paidAt = null;
      }
    }
    if (
      amountPaidCents !== invoice.amountPaidCents ||
      status !== invoice.status ||
      (paidAt?.getTime() ?? null) !== (invoice.paidAt?.getTime() ?? null)
    ) {
      await tx
        .update(invoices)
        .set({ amountPaidCents, status, paidAt })
        .where(eq(invoices.id, invoiceId));
    }
  });
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

async function assertInScope(db: DbOrTx, invoice: InvoiceRow, scope: InvoiceScope): Promise<void> {
  if (scope.kind === 'portal') {
    if (invoice.customerId !== scope.customerId || invoice.status === 'draft')
      throw notFound('Invoice');
    return;
  }
  if (scope.role === 'technician') {
    if (!invoice.jobId) throw notFound('Invoice');
    const [assigned] = await db
      .select({ jobId: jobAssignments.jobId })
      .from(jobAssignments)
      .where(
        and(eq(jobAssignments.jobId, invoice.jobId), eq(jobAssignments.staffUserId, scope.staffId)),
      );
    if (!assigned) throw notFound('Invoice');
  }
}

async function selectInvoice(
  db: DbOrTx,
  id: string,
  scope: InvoiceScope,
  lock = false,
): Promise<InvoiceRow> {
  const query = db.select().from(invoices).where(eq(invoices.id, id));
  const [invoice] = lock ? await query.for('update') : await query;
  if (!invoice) throw notFound('Invoice');
  await assertInScope(db, invoice, scope);
  return invoice;
}

export async function loadInvoiceBundle(
  db: DbOrTx,
  id: string,
  scope: InvoiceScope,
): Promise<InvoiceBundle> {
  const invoice = await selectInvoice(db, id, scope);
  const lines = await db
    .select()
    .from(invoiceLines)
    .where(eq(invoiceLines.invoiceId, id))
    .orderBy(asc(invoiceLines.sortOrder));
  const [customer] = await db.select().from(customers).where(eq(customers.id, invoice.customerId));
  if (!customer) throw notFound('Invoice');
  const property = invoice.propertyId
    ? ((await db.select().from(properties).where(eq(properties.id, invoice.propertyId)))[0] ?? null)
    : null;
  const job = invoice.jobId
    ? ((await db.select({ number: jobs.number }).from(jobs).where(eq(jobs.id, invoice.jobId)))[0] ??
      null)
    : null;
  const estimate = invoice.estimateId
    ? ((
        await db
          .select({ number: estimates.number })
          .from(estimates)
          .where(eq(estimates.id, invoice.estimateId))
      )[0] ?? null)
    : null;
  return {
    invoice,
    lines,
    customer,
    property,
    jobNumber: job?.number ?? null,
    estimateNumber: estimate?.number ?? null,
  };
}

export async function getInvoiceDto(
  db: DbOrTx,
  id: string,
  scope: InvoiceScope,
  now = new Date(),
): Promise<InvoiceDto> {
  const bundle = await loadInvoiceBundle(db, id, scope);
  const { timezone } = await getSettings(db);
  return toInvoiceDto(bundle, {
    includeCosts: scope.kind === 'staff' && scope.includeCosts,
    includeInternal: scope.kind === 'staff',
    now,
    timeZone: timezone,
  });
}

type ListQuery = z.output<typeof invoiceListQuerySchema>;

export async function listInvoices(
  db: DbOrTx,
  query: ListQuery,
  scope: InvoiceScope,
  now = new Date(),
): Promise<Page<InvoiceSummaryDto>> {
  const conditions: SQL[] = [];
  if (scope.kind === 'portal') {
    conditions.push(eq(invoices.customerId, scope.customerId), ne(invoices.status, 'draft'));
  } else if (scope.role === 'technician') {
    conditions.push(
      inArray(
        invoices.jobId,
        db
          .select({ id: jobAssignments.jobId })
          .from(jobAssignments)
          .where(eq(jobAssignments.staffUserId, scope.staffId)),
      ),
    );
  }
  if (query.status) conditions.push(eq(invoices.status, query.status));
  if (query.unpaid) conditions.push(inArray(invoices.status, ['open', 'partially_paid']));
  if (query.customerId) conditions.push(eq(invoices.customerId, query.customerId));
  if (query.jobId) conditions.push(eq(invoices.jobId, query.jobId));
  if (query.from || query.to) {
    const settings = await getSettings(db);
    if (query.from)
      conditions.push(gte(invoices.issuedAt, startOfLocalDay(query.from, settings.timezone)));
    if (query.to)
      conditions.push(
        lt(invoices.issuedAt, startOfLocalDay(addDays(query.to, 1), settings.timezone)),
      );
  }
  if (query.q) {
    const numberMatch = /^(?:inv-?)?(\d{1,9})$/i.exec(query.q);
    const matches: SQL[] = [];
    if (scope.kind === 'staff') matches.push(ilike(customers.displayName, likePattern(query.q)));
    if (numberMatch) matches.push(eq(invoices.number, Number(numberMatch[1])));
    conditions.push(matches.length ? or(...matches)! : sql`false`);
  }
  if (query.cursor && /^\d{1,9}$/.test(query.cursor))
    conditions.push(lt(invoices.number, Number(query.cursor)));

  const rows = await db
    .select({ invoice: invoices, customerName: customers.displayName, jobNumber: jobs.number })
    .from(invoices)
    .innerJoin(customers, eq(customers.id, invoices.customerId))
    .leftJoin(jobs, eq(jobs.id, invoices.jobId))
    .where(and(...conditions))
    .orderBy(desc(invoices.number))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  const { timezone } = await getSettings(db);
  return {
    items: page.map((r) => toInvoiceSummaryDto(r, now, timezone)),
    nextCursor: rows.length > query.limit && last ? String(last.invoice.number) : null,
  };
}

// ---------------------------------------------------------------------------
// Office actions
// ---------------------------------------------------------------------------

/** Draft only: price again from the job with office overrides. */
export async function repriceInvoice(
  db: DbOrTx,
  id: string,
  scope: InvoiceScope,
  overrides: InvoiceOverrides,
  reason: string,
  now = new Date(),
): Promise<{ beforeCents: number; afterCents: number }> {
  return db.transaction(async (tx) => {
    const invoice = await selectInvoice(tx, id, scope, true);
    if (invoice.status !== 'draft') {
      throw conflict(
        'Only draft invoices can be repriced. Void it and create it again from the job.',
      );
    }
    if (!invoice.jobId) throw conflict('This invoice is not linked to a job');
    const [job] = await tx.select().from(jobs).where(eq(jobs.id, invoice.jobId));
    if (!job) throw conflict('The job of this invoice no longer exists');
    const pricing = await priceJob(tx, job, overrides, now);
    await tx.delete(invoiceLines).where(eq(invoiceLines.invoiceId, id));
    await insertLines(tx, id, pricing);
    await tx
      .update(invoices)
      .set({
        ...totalsOf(pricing),
        estimateId: pricing.estimateId,
        estimateOptionId: pricing.estimateOptionId,
        pricingContext: pricingContextRecord(pricing, reason),
      })
      .where(eq(invoices.id, id));
    return { beforeCents: invoice.totalCents, afterCents: pricing.result.totalCents };
  });
}

export async function issueInvoice(
  db: DbOrTx,
  id: string,
  scope: InvoiceScope,
  now = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    const invoice = await selectInvoice(tx, id, scope, true);
    if (invoice.status !== 'draft') throw conflict('This invoice was already issued');
    // Same rule as the automatic invoice: no lines means nothing to bill (a $0 draft with lines, e.g. a
    // warranty repair fully discounted, may be issued as a paid record; no payment message goes out).
    const [line] = await tx
      .select({ id: invoiceLines.id })
      .from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, id))
      .limit(1);
    if (!line) {
      throw new AppError(409, 'nothing_to_bill', 'This invoice has nothing to bill. Void the draft instead.');
    }
    await issueInTx(tx, id, now);
  });
}

/**
 * The approved work of an estimate signed after its visit was completed:
 * builds and issues the job's invoice right away (idempotent: an existing
 * non-void invoice is returned instead). Nothing happens while the job is
 * still open; the invoice then comes with the completion as usual.
 */
export async function buildInvoiceForSignedEstimate(
  db: DbOrTx,
  estimateId: string,
  actorStaffId: string | null,
  now = new Date(),
): Promise<{ invoiceId: string | null; created: boolean }> {
  const [row] = await db
    .select({ jobId: estimates.jobId, status: jobs.status })
    .from(estimates)
    .leftJoin(jobs, eq(jobs.id, estimates.jobId))
    .where(eq(estimates.id, estimateId));
  if (!row?.jobId || row.status !== 'completed') return { invoiceId: null, created: false };
  const result = await buildInvoiceForJob(db, row.jobId, actorStaffId, { issue: true, now });
  if (result.created && result.invoiceId) {
    await auditAs(db, actorStaffId, 'invoice.created_after_signature', result.invoiceId, {
      estimateId,
      jobId: row.jobId,
    });
  }
  return result;
}

/** Owner only. Not allowed while the invoice still holds money (refund first). */
export async function voidInvoice(
  db: DbOrTx,
  id: string,
  scope: InvoiceScope,
  reason: string,
  now = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    const invoice = await selectInvoice(tx, id, scope, true);
    if (invoice.status === 'void') throw conflict('This invoice is already void');
    const held = await tx
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(
          eq(payments.invoiceId, id),
          or(
            eq(payments.status, 'processing'),
            and(
              inArray(payments.status, ['succeeded', 'refunded']),
              sql`${payments.amountCents} > ${payments.refundedCents}`,
            ),
          ),
        ),
      )
      .limit(1);
    if (held.length) throw conflict('This invoice has payments. Refund them before voiding it.');
    await tx
      .update(invoices)
      .set({ status: 'void', voidedAt: now, voidReason: reason })
      .where(eq(invoices.id, id));
  });
}

/** Sends the invoice to the customer again. */
export async function resendInvoice(
  db: DbOrTx,
  id: string,
  scope: InvoiceScope,
  now = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    const invoice = await selectInvoice(tx, id, scope, true);
    if (invoice.status === 'draft') throw conflict('Issue the invoice before sending it');
    if (invoice.status === 'void') throw conflict('A void invoice cannot be sent');
    if (balanceOf(invoice) <= 0) throw conflict('This invoice is paid in full. There is nothing to send.');
    await notifyInvoiceSent(tx, invoice, now);
  });
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

function formatPhone(e164: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}

export async function renderInvoicePdfFor(
  db: DbOrTx,
  id: string,
  scope: InvoiceScope,
  language: Language | undefined,
): Promise<{ pdf: Buffer; filename: string }> {
  const bundle = await loadInvoiceBundle(db, id, scope);
  const { invoice } = bundle;
  const [customer] = await db.select().from(customers).where(eq(customers.id, invoice.customerId));
  const settings = await getSettings(db);
  const dto = toInvoiceDto(bundle, {
    includeCosts: false,
    includeInternal: false,
    now: new Date(),
  });
  const p = bundle.property;
  const pdf = await renderInvoicePdf({
    language: language ?? bundle.customer.language,
    timezone: settings.timezone,
    number: dto.numberLabel,
    status: invoice.status,
    issuedAt: invoice.issuedAt,
    dueAt: invoice.dueAt,
    paidAt: invoice.paidAt,
    customer: {
      name: bundle.customer.displayName,
      companyName: bundle.customer.companyName,
      phone: customer?.phone ? formatPhone(customer.phone) : null,
      email: customer?.email ?? null,
    },
    serviceAddress: p
      ? [p.line2 ? `${p.line1}, ${p.line2}` : p.line1, `${p.city}, ${p.state} ${p.zip}`]
      : null,
    jobNumber: bundle.jobNumber ? `J-${bundle.jobNumber}` : null,
    estimateNumber: bundle.estimateNumber ? `E-${bundle.estimateNumber}` : null,
    lines: dto.lines.map((l) => ({
      kind: l.kind,
      description: l.description,
      quantity: l.quantity,
      unitPriceCents: l.unitPriceCents,
      amountCents: l.amountCents,
      automatic: l.automatic,
    })),
    totals: {
      itemsCents: dto.itemsCents,
      feesCents: dto.feesCents,
      discountCents: dto.discountCents,
      taxCents: dto.taxCents,
      taxRateBps: dto.taxRateBps,
      totalCents: dto.totalCents,
      amountPaidCents: dto.amountPaidCents,
      balanceCents: dto.balanceCents,
    },
    appliedRules: dto.appliedRules,
    note: dto.customerNote,
    voidReason: dto.voidReason,
  });
  return { pdf, filename: `${dto.numberLabel}.pdf` };
}
