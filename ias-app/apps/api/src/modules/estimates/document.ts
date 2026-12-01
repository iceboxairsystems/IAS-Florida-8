/**
 * The customer-facing content of an estimate: options, lines and the real
 * price of each option. The same structure is frozen as the sealed snapshot
 * when the customer signs, so what they saw, what the PDF shows and what is
 * invoiced all come from one place.
 *
 * Nothing here ever contains a cost or an internal note.
 */
import {
  lineAmountCents,
  priceInvoice,
  type AppliedRule,
  type BusinessSettings,
  type CustomerType,
  type Language,
  type LineKind,
  type ManualLineKind,
  type MembershipPlan,
  type MembershipStatus,
  type PricingContext,
  type PricingLineInput,
  type PricingMembership,
  type PricingResult,
} from '@ias/shared';
import { canonicalJson, sha256Hex } from '../../lib/crypto';
import type {
  customers,
  estimateLines,
  estimateOptions,
  estimates,
  jobs,
  properties,
} from '../../db/schema';
import { COMPANY } from '../../lib/pdf';
import { estimateTerms } from './terms';

export type EstimateRow = typeof estimates.$inferSelect;
export type EstimateOptionRow = typeof estimateOptions.$inferSelect;
export type EstimateLineRow = typeof estimateLines.$inferSelect;
export type CustomerRow = typeof customers.$inferSelect;
export type PropertyRow = typeof properties.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;

export interface EstimateBundle {
  estimate: EstimateRow;
  customer: CustomerRow;
  property: PropertyRow;
  job: JobRow | null;
  options: (EstimateOptionRow & { lines: EstimateLineRow[] })[];
}

export interface EstimateDocLine {
  id: string;
  priceBookItemId: string | null;
  kind: ManualLineKind;
  description: string;
  quantity: number;
  unitPriceCents: number;
  amountCents: number;
  taxable: boolean;
  memberDiscountEligible: boolean;
  sortOrder: number;
}

export interface EstimateDocAutomaticLine {
  kind: LineKind;
  description: string;
  amountCents: number;
  taxable: boolean;
  taxableAmountCents: number;
}

export interface EstimateDocPricing {
  itemsCents: number;
  feesCents: number;
  discountCents: number;
  taxableBaseCents: number;
  taxCents: number;
  totalCents: number;
  automaticLines: EstimateDocAutomaticLine[];
  appliedRules: AppliedRule[];
}

export interface EstimateDocOption {
  id: string;
  name: string;
  description: string | null;
  recommended: boolean;
  sortOrder: number;
  lines: EstimateDocLine[];
  pricing: EstimateDocPricing;
}

export interface EstimateDocPricingContext {
  customerType: CustomerType;
  membership: { plan: MembershipPlan; status: MembershipStatus; startedAt: string } | null;
  diagnosticVisit: boolean;
  workApprovedAndCompleted: boolean;
  afterHours: boolean;
  emergency: boolean;
  serviceDate: string;
}

export interface EstimateDocument {
  version: 1;
  estimate: {
    id: string;
    number: number;
    title: string;
    message: string | null;
    createdAt: string;
    sentAt: string | null;
    validUntil: string | null;
  };
  company: { name: string; addressLines: string[]; phone: string; email: string; web: string };
  customer: {
    id: string;
    type: CustomerType;
    displayName: string;
    companyName: string | null;
    phone: string | null;
    email: string | null;
    language: Language;
  };
  property: {
    id: string;
    label: string | null;
    line1: string;
    line2: string | null;
    city: string;
    state: string;
    zip: string;
  };
  job: { id: string; number: number; summary: string } | null;
  pricingContext: EstimateDocPricingContext;
  taxRateBps: number;
  options: EstimateDocOption[];
  terms: { version: string; en: string[]; es: string[] };
}

export interface EstimateSnapshotSignature {
  signerName: string;
  signedAt: string;
  signedVia: 'technician_device' | 'client_app';
  portalUserId: string | null;
  staffUserId: string | null;
  ip: string | null;
  userAgent: string | null;
  attachmentId: string;
  imageSha256: string;
}

/** The sealed copy stored on the estimate when it is signed. */
export interface EstimateSnapshot extends EstimateDocument {
  chosenOptionId: string;
  signature: EstimateSnapshotSignature;
}

/** sha256 of the canonical JSON (sorted keys), stable across database round trips. */
export function snapshotSha256(snapshot: EstimateSnapshot): string {
  return sha256Hex(canonicalJson(snapshot));
}

/** Minimal runtime check of a stored snapshot before it is trusted for invoicing. */
export function asSnapshot(value: unknown): EstimateSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<EstimateSnapshot>;
  if (
    v.version !== 1 ||
    typeof v.chosenOptionId !== 'string' ||
    !Array.isArray(v.options) ||
    !v.signature
  )
    return null;
  return v as EstimateSnapshot;
}

export function lineInputs(lines: EstimateLineRow[]): PricingLineInput[] {
  return lines.map((l) => ({
    ref: l.id,
    kind: l.kind as ManualLineKind,
    description: l.description,
    quantity: l.quantity,
    unitPriceCents: l.unitPriceCents,
    unitCostCents: l.unitCostCents,
    taxable: l.taxable,
    memberDiscountEligible: l.memberDiscountEligible,
  }));
}

/** Signed line amount (negative for discounts). */
export function lineAmount(line: {
  kind: string;
  quantity: number;
  unitPriceCents: number;
}): number {
  const gross = lineAmountCents(line.quantity, line.unitPriceCents);
  return line.kind === 'discount' ? -gross : gross;
}

/** When the work happens (or happened) for the member and after-hours rules. */
export function serviceDateFor(job: JobRow | null, now: Date): Date {
  return job?.startedAt ?? job?.scheduledStart ?? now;
}

/**
 * Pricing context for showing the customer what an option will cost if they
 * approve it: the diagnostic fee is waived on approval, and the job's
 * after-hours / emergency flags and the customer's membership apply.
 */
export function previewContext(
  bundle: EstimateBundle,
  membership: PricingMembership | null,
  now: Date,
): PricingContext {
  return {
    customerType: bundle.customer.type,
    membership,
    diagnosticVisit: bundle.job?.diagnosticVisit ?? false,
    workApprovedAndCompleted: true,
    afterHours: bundle.job?.afterHours ?? false,
    emergency: bundle.job?.emergency ?? false,
    serviceDate: serviceDateFor(bundle.job, now),
  };
}

export function contextToDoc(ctx: PricingContext): EstimateDocPricingContext {
  return {
    customerType: ctx.customerType,
    membership: ctx.membership
      ? {
          plan: ctx.membership.plan,
          status: ctx.membership.status,
          startedAt: ctx.membership.startedAt.toISOString(),
        }
      : null,
    diagnosticVisit: ctx.diagnosticVisit,
    workApprovedAndCompleted: ctx.workApprovedAndCompleted,
    afterHours: ctx.afterHours,
    emergency: ctx.emergency,
    serviceDate: ctx.serviceDate.toISOString(),
  };
}

export function toDocPricing(result: PricingResult): EstimateDocPricing {
  return {
    itemsCents: result.itemsCents,
    feesCents: result.feesCents,
    discountCents: result.discountCents,
    taxableBaseCents: result.taxableBaseCents,
    taxCents: result.taxCents,
    totalCents: result.totalCents,
    automaticLines: result.lines
      .filter((l) => l.automatic)
      .map((l) => ({
        kind: l.kind,
        description: l.description,
        amountCents: l.amountCents,
        taxable: l.taxable,
        taxableAmountCents: l.taxableAmountCents,
      })),
    appliedRules: result.appliedRules.map((r) =>
      r.amountCents === undefined ? { code: r.code } : { code: r.code, amountCents: r.amountCents },
    ),
  };
}

/** Prices every option with the engine. Keyed by option id. */
export function priceOptions(
  bundle: EstimateBundle,
  ctx: PricingContext,
  settings: Parameters<typeof priceInvoice>[2],
): Map<string, PricingResult> {
  const out = new Map<string, PricingResult>();
  for (const option of bundle.options)
    out.set(option.id, priceInvoice(lineInputs(option.lines), ctx, settings));
  return out;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/** The customer-facing document (no costs, no internal notes). */
export function buildEstimateDocument(
  bundle: EstimateBundle,
  ctx: PricingContext,
  pricing: Map<string, PricingResult>,
  settings: BusinessSettings,
): EstimateDocument {
  const { estimate, customer, property, job } = bundle;
  return {
    version: 1,
    estimate: {
      id: estimate.id,
      number: estimate.number,
      title: estimate.title,
      message: estimate.message,
      createdAt: estimate.createdAt.toISOString(),
      sentAt: iso(estimate.sentAt),
      validUntil: iso(estimate.validUntil),
    },
    company: {
      name: COMPANY.name,
      addressLines: [...COMPANY.addressLines],
      phone: COMPANY.phone,
      email: COMPANY.email,
      web: COMPANY.web,
    },
    customer: {
      id: customer.id,
      type: customer.type,
      displayName: customer.displayName,
      companyName: customer.companyName,
      phone: customer.phone,
      email: customer.email,
      language: customer.language,
    },
    property: {
      id: property.id,
      label: property.label,
      line1: property.line1,
      line2: property.line2,
      city: property.city,
      state: property.state,
      zip: property.zip,
    },
    job: job ? { id: job.id, number: job.number, summary: job.summary } : null,
    pricingContext: contextToDoc(ctx),
    taxRateBps: settings.salesTaxRateBps,
    options: bundle.options.map((option) => ({
      id: option.id,
      name: option.name,
      description: option.description,
      recommended: option.recommended,
      sortOrder: option.sortOrder,
      lines: option.lines.map((l) => ({
        id: l.id,
        priceBookItemId: l.priceBookItemId,
        kind: l.kind as ManualLineKind,
        description: l.description,
        quantity: l.quantity,
        unitPriceCents: l.unitPriceCents,
        amountCents: lineAmount(l),
        taxable: l.taxable,
        memberDiscountEligible: l.memberDiscountEligible,
        sortOrder: l.sortOrder,
      })),
      pricing: toDocPricing(pricing.get(option.id)!),
    })),
    terms: estimateTerms(settings),
  };
}

/** Owner-only cost and margin of an option, computed from the stored line costs. */
export function costAndMargin(
  lines: Pick<EstimateLineRow, 'kind' | 'quantity' | 'unitCostCents'>[],
  pricing: Pick<EstimateDocPricing, 'itemsCents' | 'feesCents' | 'discountCents'>,
): { costCents: number | null; marginCents: number | null } {
  const known = lines.every((l) => l.kind === 'discount' || l.unitCostCents !== null);
  if (!known) return { costCents: null, marginCents: null };
  const costCents = lines.reduce(
    (sum, l) =>
      l.kind === 'discount' ? sum : sum + lineAmountCents(l.quantity, l.unitCostCents ?? 0),
    0,
  );
  const preTax = Math.max(0, pricing.itemsCents + pricing.feesCents - pricing.discountCents);
  return { costCents, marginCents: preTax - costCents };
}
