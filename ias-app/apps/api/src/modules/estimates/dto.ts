/**
 * Estimate response mappers. Costs only with `includeCosts` (owner), internal
 * notes only with `includeInternal` (staff). Portal callers get neither.
 */
import {
  estimateNumberLabel,
  type EstimateDto,
  type EstimateOptionPricingDto,
  type EstimateStatus,
  type EstimateSummaryDto,
} from '@ias/shared';
import {
  costAndMargin,
  type EstimateBundle,
  type EstimateDocPricing,
  type EstimateDocument,
  type EstimateRow,
} from './document';

export interface EstimateDtoOptions {
  includeCosts: boolean;
  includeInternal: boolean;
  /** Whether the caller may sign it (portal: only approvers). */
  callerMaySign: boolean;
  now: Date;
  /** Result of re-hashing the sealed copy (signed estimates only). */
  sealVerified: boolean | null;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/** Sent estimates past their validity show as expired right away. */
export function effectiveStatus(
  row: Pick<EstimateRow, 'status' | 'validUntil'>,
  now: Date,
): EstimateStatus {
  if (
    (row.status === 'sent' || row.status === 'viewed') &&
    row.validUntil &&
    row.validUntil.getTime() <= now.getTime()
  )
    return 'expired';
  return row.status;
}

function pricingDto(
  pricing: EstimateDocPricing,
  costs: { costCents: number | null; marginCents: number | null } | null,
): EstimateOptionPricingDto {
  return {
    itemsCents: pricing.itemsCents,
    feesCents: pricing.feesCents,
    discountCents: pricing.discountCents,
    taxableBaseCents: pricing.taxableBaseCents,
    taxCents: pricing.taxCents,
    totalCents: pricing.totalCents,
    automaticLines: pricing.automaticLines.map((l) => ({
      kind: l.kind,
      description: l.description,
      amountCents: l.amountCents,
      taxable: l.taxable,
    })),
    appliedRules: pricing.appliedRules.map((r) => ({ ...r })),
    ...(costs ? { costCents: costs.costCents, marginCents: costs.marginCents } : {}),
  };
}

/**
 * `document` supplies the customer-facing options, lines and prices: the
 * sealed snapshot for signed estimates, a live preview otherwise.
 */
export function toEstimateDto(
  bundle: EstimateBundle,
  document: EstimateDocument,
  options: EstimateDtoOptions,
): EstimateDto {
  const { estimate, customer, property, job } = bundle;
  const status = effectiveStatus(estimate, options.now);
  const liveLines = new Map(bundle.options.flatMap((o) => o.lines.map((l) => [l.id, l] as const)));
  const signable = !estimate.locked && (status === 'sent' || status === 'viewed');

  return {
    id: estimate.id,
    number: estimate.number,
    numberLabel: estimateNumberLabel(estimate.number),
    status,
    title: estimate.title,
    message: estimate.message,
    ...(options.includeInternal ? { internalNotes: estimate.internalNotes } : {}),
    customer: {
      id: customer.id,
      type: customer.type,
      displayName: customer.displayName,
      companyName: customer.companyName,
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
    jobId: estimate.jobId,
    jobNumber: job?.number ?? null,
    sentAt: iso(estimate.sentAt),
    viewedAt: iso(estimate.viewedAt),
    validUntil: iso(estimate.validUntil),
    approvedOptionId: estimate.approvedOptionId,
    declinedAt: iso(estimate.declinedAt),
    declineReason: estimate.declineReason,
    voidedAt: iso(estimate.voidedAt),
    locked: estimate.locked,
    signature:
      estimate.locked && estimate.signedAt && estimate.snapshotSha256
        ? {
            signedAt: estimate.signedAt.toISOString(),
            signerName: estimate.signedByName ?? '',
            signedVia: estimate.signedVia === 'client_app' ? 'client_app' : 'technician_device',
            snapshotSha256: estimate.snapshotSha256,
            sealVerified: options.sealVerified ?? false,
          }
        : null,
    canSign: signable && options.callerMaySign,
    options: [...document.options]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((option) => {
        const rows = option.lines.map((l) => liveLines.get(l.id)).filter((l) => l !== undefined);
        const costs = options.includeCosts
          ? costAndMargin(
              rows.length === option.lines.length
                ? rows
                : option.lines.map((l) => ({ ...l, unitCostCents: null })),
              option.pricing,
            )
          : null;
        return {
          id: option.id,
          name: option.name,
          description: option.description,
          recommended: option.recommended,
          sortOrder: option.sortOrder,
          approved: estimate.approvedOptionId === option.id,
          lines: [...option.lines]
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((l) => ({
              id: l.id,
              optionId: option.id,
              priceBookItemId: l.priceBookItemId,
              kind: l.kind,
              description: l.description,
              quantity: l.quantity,
              unitPriceCents: l.unitPriceCents,
              amountCents: l.amountCents,
              ...(options.includeCosts
                ? { unitCostCents: liveLines.get(l.id)?.unitCostCents ?? null }
                : {}),
              taxable: l.taxable,
              memberDiscountEligible: l.memberDiscountEligible,
              sortOrder: l.sortOrder,
            })),
          pricing: pricingDto(option.pricing, costs),
        };
      }),
    createdAt: estimate.createdAt.toISOString(),
    updatedAt: estimate.updatedAt.toISOString(),
  };
}

export interface EstimateSummaryRow {
  estimate: EstimateRow;
  customerName: string;
  jobNumber: number | null;
  optionSubtotals: number[];
  /** Each option's total as the estimate shows it (estimateDocument); null when it could not be priced. */
  optionTotals: number[] | null;
  approvedTotalCents: number | null;
}

export function toEstimateSummaryDto(row: EstimateSummaryRow, now: Date): EstimateSummaryDto {
  const { estimate } = row;
  const subtotals = row.optionSubtotals.length ? row.optionSubtotals : [0];
  return {
    id: estimate.id,
    number: estimate.number,
    numberLabel: estimateNumberLabel(estimate.number),
    status: effectiveStatus(estimate, now),
    title: estimate.title,
    customerId: estimate.customerId,
    customerName: row.customerName,
    propertyId: estimate.propertyId,
    jobId: estimate.jobId,
    jobNumber: row.jobNumber,
    optionCount: row.optionSubtotals.length,
    minSubtotalCents: Math.min(...subtotals),
    maxSubtotalCents: Math.max(...subtotals),
    minTotalCents:
      row.optionTotals === null
        ? null
        : row.optionTotals.length
          ? Math.min(...row.optionTotals)
          : 0,
    maxTotalCents:
      row.optionTotals === null
        ? null
        : row.optionTotals.length
          ? Math.max(...row.optionTotals)
          : 0,
    approvedTotalCents: row.approvedTotalCents,
    sentAt: iso(estimate.sentAt),
    validUntil: iso(estimate.validUntil),
    signedAt: iso(estimate.signedAt),
    createdAt: estimate.createdAt.toISOString(),
  };
}
