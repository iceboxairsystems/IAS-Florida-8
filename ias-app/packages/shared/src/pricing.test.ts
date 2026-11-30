import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from './settings';
import { lineAmountCents, priceInvoice, type PricingContext, type PricingLineInput } from './pricing';
import { isAfterHours } from './hours';

const base: PricingContext = {
  customerType: 'residential',
  membership: null,
  diagnosticVisit: true,
  workApprovedAndCompleted: false,
  afterHours: false,
  emergency: false,
  serviceDate: new Date('2026-12-01T15:00:00Z'),
};

const capacitor: PricingLineInput = {
  kind: 'material',
  description: 'Dual run capacitor 45/5',
  quantity: 1,
  unitPriceCents: 28500,
  unitCostCents: 3500,
  taxable: true,
  memberDiscountEligible: true,
};
const labor: PricingLineInput = {
  kind: 'labor',
  description: 'Labor',
  quantity: 1.5,
  unitPriceCents: 12000,
  unitCostCents: 4000,
  taxable: false,
  memberDiscountEligible: true,
};

describe('priceInvoice', () => {
  it('charges the $99 diagnostic + 7% tax = $105.93 when the customer declines the work', () => {
    const r = priceInvoice([], base, DEFAULT_SETTINGS);
    expect(r.feesCents).toBe(9900);
    expect(r.taxCents).toBe(693);
    expect(r.totalCents).toBe(10593);
    expect(r.appliedRules.map((x) => x.code)).toEqual(['diagnostic_fee_charged']);
  });

  it('waives the diagnostic when the work was approved and completed', () => {
    const r = priceInvoice([capacitor], { ...base, workApprovedAndCompleted: true }, DEFAULT_SETTINGS);
    expect(r.feesCents).toBe(0);
    expect(r.lines.some((l) => l.kind === 'diagnostic_fee')).toBe(false);
    expect(r.taxCents).toBe(1995); // 7% of 285.00
    expect(r.totalCents).toBe(28500 + 1995);
    expect(r.appliedRules[0]?.code).toBe('diagnostic_fee_waived_work_completed');
  });

  it('gives Deep Freeze members no diagnostic fee and 10% off repairs, with tax on the discounted amount', () => {
    const membership = { plan: 'deep_freeze' as const, status: 'active' as const, startedAt: new Date('2026-01-01') };
    const r = priceInvoice([capacitor, labor], { ...base, membership }, DEFAULT_SETTINGS);
    expect(r.feesCents).toBe(0);
    // Eligible: 285.00 taxable + 180.00 non-taxable -> discount 28.50 + 18.00
    expect(r.discountCents).toBe(4650);
    expect(r.taxableBaseCents).toBe(28500 - 2850);
    expect(r.taxCents).toBe(1796); // 7% of 256.50 = 17.955 -> 17.96
    expect(r.totalCents).toBe(28500 + 18000 - 4650 + 1796);
  });

  it('charges the $175 after-hours fee to non-members', () => {
    const r = priceInvoice([capacitor], { ...base, workApprovedAndCompleted: true, afterHours: true }, DEFAULT_SETTINGS);
    expect(r.feesCents).toBe(17500);
    expect(r.lines.find((l) => l.kind === 'after_hours_fee')?.amountCents).toBe(17500);
  });

  it('waives the after-hours fee for member emergencies only after 30 days of membership', () => {
    const ctx = { ...base, afterHours: true, emergency: true, workApprovedAndCompleted: true };
    const young = { plan: 'deep_freeze' as const, status: 'active' as const, startedAt: new Date('2026-11-20T00:00:00Z') };
    const old = { ...young, startedAt: new Date('2026-10-01T00:00:00Z') };
    expect(priceInvoice([], { ...ctx, membership: young }, DEFAULT_SETTINGS).feesCents).toBe(17500);
    expect(priceInvoice([], { ...ctx, membership: old }, DEFAULT_SETTINGS).feesCents).toBe(0);
    // Not an emergency: fee applies even for long-time members.
    expect(priceInvoice([], { ...ctx, emergency: false, membership: old }, DEFAULT_SETTINGS).feesCents).toBe(17500);
  });

  it('treats past-due members as non-members', () => {
    const membership = { plan: 'deep_freeze' as const, status: 'past_due' as const, startedAt: new Date('2026-01-01') };
    const r = priceInvoice([capacitor], { ...base, membership }, DEFAULT_SETTINGS);
    expect(r.feesCents).toBe(9900);
    expect(r.discountCents).toBe(0);
  });

  it('adds no automatic fees or discounts for commercial customers', () => {
    const r = priceInvoice([capacitor], { ...base, customerType: 'commercial', afterHours: true }, DEFAULT_SETTINGS);
    expect(r.feesCents).toBe(0);
    expect(r.appliedRules.map((x) => x.code)).toEqual(['commercial_agreement_pricing']);
  });

  it('honours office overrides and records them', () => {
    const r = priceInvoice(
      [],
      { ...base, afterHours: true, overrides: { waiveDiagnosticFee: true, waiveAfterHoursFee: true } },
      DEFAULT_SETTINGS,
    );
    expect(r.totalCents).toBe(0);
    expect(r.appliedRules.map((x) => x.code)).toEqual(['diagnostic_fee_waived_override', 'after_hours_fee_waived_override']);
  });

  it('subtracts manual discounts and never goes below zero', () => {
    const discount: PricingLineInput = {
      kind: 'discount',
      description: 'Courtesy',
      quantity: 1,
      unitPriceCents: 999999,
      taxable: false,
      memberDiscountEligible: false,
    };
    const r = priceInvoice([capacitor, discount], { ...base, workApprovedAndCompleted: true }, DEFAULT_SETTINGS);
    expect(r.totalCents).toBeGreaterThanOrEqual(0);
  });

  it('computes owner margins and hides them when a cost is unknown', () => {
    const r = priceInvoice([capacitor, labor], { ...base, workApprovedAndCompleted: true }, DEFAULT_SETTINGS);
    expect(r.costCents).toBe(3500 + 6000);
    expect(r.marginCents).toBe(28500 + 18000 - 9500);
    const unknown = priceInvoice([{ ...capacitor, unitCostCents: null }], base, DEFAULT_SETTINGS);
    expect(unknown.costCents).toBeNull();
  });

  it('rejects invalid quantities and prices', () => {
    expect(() => priceInvoice([{ ...capacitor, quantity: 0 }], base, DEFAULT_SETTINGS)).toThrow();
    expect(() => priceInvoice([{ ...capacitor, quantity: 1.234 }], base, DEFAULT_SETTINGS)).toThrow();
    expect(() => priceInvoice([{ ...capacitor, unitPriceCents: 10.5 }], base, DEFAULT_SETTINGS)).toThrow();
  });

  it('multiplies quantities without floating point drift', () => {
    expect(lineAmountCents(0.1, 3)).toBe(0);
    expect(lineAmountCents(1.15, 1000)).toBe(1150);
    expect(lineAmountCents(2.5, 12345)).toBe(30863);
  });
});

describe('isAfterHours (America/New_York)', () => {
  it('weekday 10 AM is regular, 6 PM is after hours', () => {
    expect(isAfterHours(new Date('2026-12-01T15:00:00Z'), DEFAULT_SETTINGS)).toBe(false); // Tue 10:00 EST
    expect(isAfterHours(new Date('2026-12-01T23:00:00Z'), DEFAULT_SETTINGS)).toBe(true); // Tue 18:00 EST
  });
  it('weekends and holidays are after hours', () => {
    expect(isAfterHours(new Date('2026-12-05T15:00:00Z'), DEFAULT_SETTINGS)).toBe(true); // Saturday
    expect(isAfterHours(new Date('2026-12-25T15:00:00Z'), { ...DEFAULT_SETTINGS, holidays: ['2026-12-25'] })).toBe(true);
  });
  it('handles daylight saving time', () => {
    expect(isAfterHours(new Date('2026-07-01T12:30:00Z'), DEFAULT_SETTINGS)).toBe(false); // Wed 08:30 EDT
    expect(isAfterHours(new Date('2026-07-01T11:30:00Z'), DEFAULT_SETTINGS)).toBe(true); // Wed 07:30 EDT
  });
});
