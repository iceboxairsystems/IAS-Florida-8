/**
 * Turns the pricing the API computed for an estimate option (or an invoice)
 * into the rows people read: items, automatic fees and discounts, tax, total,
 * plus short notes for the rules that were applied (fees waived, member
 * discount). Nothing is computed here that the API didn't already compute;
 * this only arranges and labels it.
 */
import {
  APPLIED_RULE_LABELS,
  AUTOMATIC_LINE_LABELS,
  type AppliedRule,
  type AppliedRuleCode,
  type EstimateAutomaticLineDto,
  type EstimateLineDto,
  type EstimateOptionDto,
  type Language,
} from '@ias/shared';

export type TotalsRowKind = 'items' | 'automatic' | 'discount' | 'tax' | 'total';

export interface TotalsRow {
  id: string;
  kind: TotalsRowKind;
  /** Label already in the requested language (null: the caller labels it by kind). */
  label: string | null;
  cents: number;
}

export interface PricingLike {
  itemsCents: number;
  feesCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  automaticLines?: EstimateAutomaticLineDto[];
  appliedRules: AppliedRule[];
}

/** Rules that already appear as a row (charged fees, the member discount line). */
const ROW_RULES: readonly AppliedRuleCode[] = [
  'diagnostic_fee_charged',
  'after_hours_fee_charged',
  'member_discount_applied',
];

/** Rules that put money back in a member's pocket. */
const MEMBER_SAVING_RULES: readonly AppliedRuleCode[] = [
  'member_discount_applied',
  'diagnostic_fee_waived_member',
  'after_hours_fee_waived_member_emergency',
];

export function automaticLineLabel(
  line: Pick<EstimateAutomaticLineDto, 'kind' | 'description'>,
  language: Language,
): string {
  return AUTOMATIC_LINE_LABELS[line.kind]?.[language] ?? line.description;
}

export function appliedRuleLabel(code: AppliedRuleCode, language: Language): string {
  return APPLIED_RULE_LABELS[code][language];
}

/**
 * Rows for a totals table. Manual discounts (discount lines typed by staff)
 * are the part of `discountCents` not explained by an automatic line.
 */
export function totalsRows(pricing: PricingLike, language: Language): TotalsRow[] {
  const rows: TotalsRow[] = [
    { id: 'items', kind: 'items', label: null, cents: pricing.itemsCents },
  ];
  const automatic = pricing.automaticLines ?? [];
  let automaticDiscount = 0;
  automatic.forEach((line, index) => {
    if (line.amountCents < 0) automaticDiscount += -line.amountCents;
    rows.push({
      id: `auto-${index}-${line.kind}`,
      kind: 'automatic',
      label: automaticLineLabel(line, language),
      cents: line.amountCents,
    });
  });
  const manualDiscount = pricing.discountCents - automaticDiscount;
  if (manualDiscount > 0)
    rows.push({ id: 'discount', kind: 'discount', label: null, cents: -manualDiscount });
  rows.push({ id: 'tax', kind: 'tax', label: null, cents: pricing.taxCents });
  rows.push({ id: 'total', kind: 'total', label: null, cents: pricing.totalCents });
  return rows;
}

/** Notes for rules that aren't rows already: waived fees and commercial pricing. */
export function ruleNotes(
  rules: readonly AppliedRule[],
  language: Language,
): { code: AppliedRuleCode; label: string; cents: number | null }[] {
  return rules
    .filter((r) => !ROW_RULES.includes(r.code))
    .map((r) => ({
      code: r.code,
      label: appliedRuleLabel(r.code, language),
      cents: r.amountCents ?? null,
    }));
}

/** What a Deep Freeze member saves on this option (discount + waived fees). */
export function memberSavingsCents(rules: readonly AppliedRule[]): number {
  return rules
    .filter((r) => MEMBER_SAVING_RULES.includes(r.code))
    .reduce((sum, r) => sum + (r.amountCents ?? 0), 0);
}

/** Lowest and highest total across options (what the customer will see as "from … to …"). */
export function optionTotalRange(
  options: readonly Pick<EstimateOptionDto, 'pricing'>[],
): { min: number; max: number } | null {
  if (!options.length) return null;
  const totals = options.map((o) => o.pricing.totalCents);
  return { min: Math.min(...totals), max: Math.max(...totals) };
}

/** Margin as a fraction of the pre-tax total (owner only). Null when unknown or nothing billed. */
export function marginRatio(pricing: {
  marginCents?: number | null;
  totalCents: number;
  taxCents: number;
}): number | null {
  if (pricing.marginCents == null) return null;
  const preTax = pricing.totalCents - pricing.taxCents;
  return preTax > 0 ? pricing.marginCents / preTax : null;
}

/** "3f9a1c0b…7d21": enough of the seal hash to read aloud or compare on paper. */
export function shortHash(sha256: string, head = 8, tail = 4): string {
  const clean = sha256.trim().toLowerCase();
  if (clean.length <= head + tail + 1) return clean;
  return `${clean.slice(0, head)}…${clean.slice(-tail)}`;
}

/** The option to preselect: the approved one, else the recommended one, else the first. */
export function defaultOptionId(
  options: readonly Pick<EstimateOptionDto, 'id' | 'approved' | 'recommended'>[],
): string | null {
  return (
    (options.find((o) => o.approved) ?? options.find((o) => o.recommended) ?? options[0])?.id ??
    null
  );
}

/**
 * Lines that still need a price: "quote on site" items from the price list are $0 until the
 * technician types the quoted amount. Discounts are the only lines that may legitimately be $0.
 */
export function unpricedLines(option: Pick<EstimateOptionDto, 'lines'>): EstimateLineDto[] {
  return option.lines.filter((l) => l.kind !== 'discount' && l.unitPriceCents === 0);
}

/** "Compressor Replacement (quote on site)" → "Compressor Replacement": the customer never reads the hint. */
export function stripQuoteSuffix(name: string): string {
  return name.replace(/\s*\((quote on site|cotizar en sitio)\)\s*$/i, '').trim() || name;
}
