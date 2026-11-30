/**
 * Pricing engine: turns the lines the customer approved into a priced
 * invoice, adding the automatic charges and discounts so nobody calculates
 * them by hand.
 *
 * Rules (owner-editable values live in BusinessSettings):
 * - Residential diagnostic fee ($99 + tax) is charged when a diagnostic visit
 *   happened, unless the customer approved the work and it was completed, or
 *   the customer is an active Deep Freeze member.
 * - After-hours fee ($175) for residential visits outside regular hours.
 *   Deep Freeze members don't pay it on emergencies once the membership is 30
 *   days old.
 * - Deep Freeze members get 10% off repair lines (service, labor, material and
 *   equipment lines marked as eligible).
 * - Commercial (Glacier) pricing follows each written agreement, so no automatic
 *   fee or discount is added for commercial customers.
 * - Sales tax applies to taxable lines after discounts.
 *
 * All amounts are integer cents. Pure function: no I/O, same input, same output.
 */
import type { BusinessSettings } from './settings';
import type { CustomerType, LineKind, MembershipPlan, MembershipStatus } from './enums';

/** Line kinds a person can add; the automatic kinds come from the engine. */
export const MANUAL_LINE_KINDS = ['service', 'labor', 'material', 'equipment', 'fee', 'discount'] as const;
export type ManualLineKind = (typeof MANUAL_LINE_KINDS)[number];

export interface PricingLineInput {
  /** Optional reference carried through to the output (e.g. the estimate line id). */
  ref?: string;
  kind: ManualLineKind;
  description: string;
  /** Up to two decimals (e.g. 1.5 hours). */
  quantity: number;
  /** Price per unit in cents. For `discount` lines, the positive amount to subtract. */
  unitPriceCents: number;
  /** Owner-only cost per unit, used for margins. Never shown to customers. */
  unitCostCents?: number | null;
  taxable: boolean;
  /** Whether the Deep Freeze repair discount applies to this line. */
  memberDiscountEligible: boolean;
}

export interface PricingMembership {
  plan: MembershipPlan;
  status: MembershipStatus;
  startedAt: Date;
}

export interface PricingContext {
  customerType: CustomerType;
  membership: PricingMembership | null;
  /** True when the visit was a diagnostic visit. */
  diagnosticVisit: boolean;
  /** True when the customer approved the work and it was completed on this job. */
  workApprovedAndCompleted: boolean;
  /** True when the visit happened outside regular hours (see isAfterHours). */
  afterHours: boolean;
  /** True for emergencies (loss of cooling, active water leak, electrical hazard). */
  emergency: boolean;
  /** When the service happened; used for the member after-hours waiver. */
  serviceDate: Date;
  /** Office overrides. Each one is recorded in appliedRules so it shows up in the audit trail. */
  overrides?: {
    waiveDiagnosticFee?: boolean;
    waiveAfterHoursFee?: boolean;
  };
}

export type AppliedRuleCode =
  | 'diagnostic_fee_charged'
  | 'diagnostic_fee_waived_work_completed'
  | 'diagnostic_fee_waived_member'
  | 'diagnostic_fee_waived_override'
  | 'after_hours_fee_charged'
  | 'after_hours_fee_waived_member_emergency'
  | 'after_hours_fee_waived_override'
  | 'member_discount_applied'
  | 'commercial_agreement_pricing';

export interface AppliedRule {
  code: AppliedRuleCode;
  amountCents?: number;
}

export interface PricedLine {
  ref?: string;
  kind: LineKind;
  description: string;
  quantity: number;
  unitPriceCents: number;
  unitCostCents: number | null;
  /** Signed: negative for discounts. */
  amountCents: number;
  /** Signed part of `amountCents` that counts toward taxable sales. */
  taxableAmountCents: number;
  taxable: boolean;
  /** True for lines the engine added. */
  automatic: boolean;
}

export interface PricingResult {
  lines: PricedLine[];
  /** Sum of manual non-discount lines. */
  itemsCents: number;
  /** Diagnostic + after-hours fees added by the engine. */
  feesCents: number;
  /** Member discount + manual discounts, as a positive number. */
  discountCents: number;
  taxableBaseCents: number;
  taxCents: number;
  totalCents: number;
  /** Owner-only. Null when any line has no cost. */
  costCents: number | null;
  /** Owner-only: total before tax minus cost. Null when cost is unknown. */
  marginCents: number | null;
  appliedRules: AppliedRule[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Round half away from zero to an integer. */
export function roundHalfUp(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value));
}

/** Quantity × unit price in cents, avoiding binary floating point drift. */
export function lineAmountCents(quantity: number, unitPriceCents: number): number {
  const hundredths = Math.round(quantity * 100);
  return roundHalfUp((hundredths * unitPriceCents) / 100);
}

/** Applies basis points to an amount, rounding half up. */
export function applyBps(amountCents: number, bps: number): number {
  return roundHalfUp((amountCents * bps) / 10000);
}

export function isActiveDeepFreeze(membership: PricingMembership | null): membership is PricingMembership {
  return membership !== null && membership.plan === 'deep_freeze' && membership.status === 'active';
}

export function validatePricingLine(line: PricingLineInput): void {
  if (!Number.isFinite(line.quantity) || line.quantity <= 0) throw new RangeError('Quantity must be greater than 0');
  if (Math.abs(line.quantity * 100 - Math.round(line.quantity * 100)) > 1e-9)
    throw new RangeError('Quantity allows at most two decimals');
  if (!Number.isInteger(line.unitPriceCents) || line.unitPriceCents < 0)
    throw new RangeError('Unit price must be a non-negative whole number of cents');
  if (line.unitCostCents != null && (!Number.isInteger(line.unitCostCents) || line.unitCostCents < 0))
    throw new RangeError('Unit cost must be a non-negative whole number of cents');
}

export function priceInvoice(
  inputs: PricingLineInput[],
  context: PricingContext,
  settings: Pick<
    BusinessSettings,
    | 'salesTaxRateBps'
    | 'diagnosticFeeCents'
    | 'diagnosticFeeTaxable'
    | 'afterHoursFeeCents'
    | 'afterHoursFeeTaxable'
    | 'memberRepairDiscountBps'
    | 'memberAfterHoursWaiverAfterDays'
  >,
): PricingResult {
  const lines: PricedLine[] = [];
  const appliedRules: AppliedRule[] = [];
  const residential = context.customerType === 'residential';
  const member = residential && isActiveDeepFreeze(context.membership);

  let itemsCents = 0;
  let manualDiscountCents = 0;
  let eligibleTaxable = 0;
  let eligibleNonTaxable = 0;

  for (const input of inputs) {
    validatePricingLine(input);
    const gross = lineAmountCents(input.quantity, input.unitPriceCents);
    const isDiscount = input.kind === 'discount';
    const amount = isDiscount ? -gross : gross;
    if (isDiscount) manualDiscountCents += gross;
    else itemsCents += gross;
    if (!isDiscount && input.memberDiscountEligible) {
      if (input.taxable) eligibleTaxable += gross;
      else eligibleNonTaxable += gross;
    }
    lines.push({
      ...(input.ref !== undefined ? { ref: input.ref } : {}),
      kind: input.kind,
      description: input.description,
      quantity: input.quantity,
      unitPriceCents: input.unitPriceCents,
      unitCostCents: input.unitCostCents ?? null,
      amountCents: amount,
      taxableAmountCents: input.taxable ? amount : 0,
      taxable: input.taxable,
      automatic: false,
    });
  }

  let feesCents = 0;
  const addFee = (kind: 'diagnostic_fee' | 'after_hours_fee', description: string, cents: number, taxable: boolean) => {
    feesCents += cents;
    lines.push({
      kind,
      description,
      quantity: 1,
      unitPriceCents: cents,
      unitCostCents: 0,
      amountCents: cents,
      taxableAmountCents: taxable ? cents : 0,
      taxable,
      automatic: true,
    });
  };

  if (!residential) {
    appliedRules.push({ code: 'commercial_agreement_pricing' });
  } else {
    // Diagnostic fee.
    if (context.diagnosticVisit) {
      if (member) appliedRules.push({ code: 'diagnostic_fee_waived_member', amountCents: settings.diagnosticFeeCents });
      else if (context.workApprovedAndCompleted)
        appliedRules.push({ code: 'diagnostic_fee_waived_work_completed', amountCents: settings.diagnosticFeeCents });
      else if (context.overrides?.waiveDiagnosticFee)
        appliedRules.push({ code: 'diagnostic_fee_waived_override', amountCents: settings.diagnosticFeeCents });
      else {
        addFee('diagnostic_fee', 'Diagnostic visit', settings.diagnosticFeeCents, settings.diagnosticFeeTaxable);
        appliedRules.push({ code: 'diagnostic_fee_charged', amountCents: settings.diagnosticFeeCents });
      }
    }

    // After-hours fee.
    if (context.afterHours) {
      const memberDays = member ? (context.serviceDate.getTime() - context.membership!.startedAt.getTime()) / DAY_MS : -1;
      const memberWaiver = member && context.emergency && memberDays >= settings.memberAfterHoursWaiverAfterDays;
      if (memberWaiver)
        appliedRules.push({ code: 'after_hours_fee_waived_member_emergency', amountCents: settings.afterHoursFeeCents });
      else if (context.overrides?.waiveAfterHoursFee)
        appliedRules.push({ code: 'after_hours_fee_waived_override', amountCents: settings.afterHoursFeeCents });
      else {
        addFee('after_hours_fee', 'After-hours service', settings.afterHoursFeeCents, settings.afterHoursFeeTaxable);
        appliedRules.push({ code: 'after_hours_fee_charged', amountCents: settings.afterHoursFeeCents });
      }
    }
  }

  // Member repair discount, split by taxability so tax stays exact.
  let memberDiscountCents = 0;
  if (member && settings.memberRepairDiscountBps > 0 && eligibleTaxable + eligibleNonTaxable > 0) {
    const taxablePart = applyBps(eligibleTaxable, settings.memberRepairDiscountBps);
    const nonTaxablePart = applyBps(eligibleNonTaxable, settings.memberRepairDiscountBps);
    memberDiscountCents = taxablePart + nonTaxablePart;
    if (memberDiscountCents > 0) {
      lines.push({
        kind: 'member_discount',
        description: 'Deep Freeze member discount',
        quantity: 1,
        unitPriceCents: memberDiscountCents,
        unitCostCents: 0,
        amountCents: -memberDiscountCents,
        taxableAmountCents: -taxablePart,
        taxable: taxablePart > 0,
        automatic: true,
      });
      appliedRules.push({ code: 'member_discount_applied', amountCents: memberDiscountCents });
    }
  }

  const taxableBaseCents = Math.max(0, lines.reduce((sum, l) => sum + l.taxableAmountCents, 0));
  const taxCents = applyBps(taxableBaseCents, settings.salesTaxRateBps);
  const discountCents = manualDiscountCents + memberDiscountCents;
  const preTax = itemsCents + feesCents - discountCents;
  const totalCents = Math.max(0, preTax + taxCents);

  const costKnown = inputs.every((l) => l.kind === 'discount' || l.unitCostCents != null);
  const costCents = costKnown
    ? inputs.reduce((sum, l) => (l.kind === 'discount' ? sum : sum + lineAmountCents(l.quantity, l.unitCostCents ?? 0)), 0)
    : null;
  const marginCents = costCents === null ? null : Math.max(0, preTax) - costCents;

  return {
    lines,
    itemsCents,
    feesCents,
    discountCents,
    taxableBaseCents,
    taxCents,
    totalCents,
    costCents,
    marginCents,
    appliedRules,
  };
}
