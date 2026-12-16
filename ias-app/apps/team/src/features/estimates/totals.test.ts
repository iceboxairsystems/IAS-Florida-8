// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { EstimateLineDto, EstimateOptionPricingDto } from '@ias/shared';
import { parseQuantity } from './components/QuantityStepper';
import { filterPriceBook, itemName } from './components/PriceBookSheet';
import {
  defaultOptionId,
  marginRatio,
  memberSavingsCents,
  optionTotalRange,
  ruleNotes,
  shortHash,
  stripQuoteSuffix,
  totalsRows,
  unpricedLines,
} from './totals';

/** Member repair: $285 capacitor + $245 contactor, 10% member discount, diagnostic waived, 7% tax. */
const member: EstimateOptionPricingDto = {
  itemsCents: 53000,
  feesCents: 0,
  discountCents: 5300,
  taxableBaseCents: 47700,
  taxCents: 3339,
  totalCents: 51039,
  automaticLines: [
    {
      kind: 'member_discount',
      description: 'Deep Freeze member discount',
      amountCents: -5300,
      taxable: true,
    },
  ],
  appliedRules: [
    { code: 'diagnostic_fee_waived_member', amountCents: 9900 },
    { code: 'member_discount_applied', amountCents: 5300 },
  ],
};

/** Non-member after hours with a manual $20 discount. */
const afterHours: EstimateOptionPricingDto = {
  itemsCents: 28500,
  feesCents: 17500,
  discountCents: 2000,
  taxableBaseCents: 28500,
  taxCents: 1995,
  totalCents: 45995,
  automaticLines: [
    {
      kind: 'after_hours_fee',
      description: 'After-hours service',
      amountCents: 17500,
      taxable: false,
    },
  ],
  appliedRules: [
    { code: 'diagnostic_fee_waived_work_completed', amountCents: 9900 },
    { code: 'after_hours_fee_charged', amountCents: 17500 },
  ],
  costCents: 9000,
  marginCents: 35000,
};

describe('estimate totals display', () => {
  it('lists items, automatic lines in the right language, tax and total', () => {
    const rows = totalsRows(member, 'es');
    expect(rows.map((r) => r.kind)).toEqual(['items', 'automatic', 'tax', 'total']);
    expect(rows[1]).toMatchObject({ label: 'Descuento de miembro Deep Freeze', cents: -5300 });
    expect(rows.at(-1)?.cents).toBe(51039);
  });

  it('shows manual discounts separately from the automatic member discount', () => {
    const rows = totalsRows(afterHours, 'en');
    expect(rows.find((r) => r.kind === 'automatic')).toMatchObject({
      label: 'After-hours service',
      cents: 17500,
    });
    expect(rows.find((r) => r.kind === 'discount')?.cents).toBe(-2000);
    expect(totalsRows(member, 'en').some((r) => r.kind === 'discount')).toBe(false);
  });

  it('adds up to the total the API computed', () => {
    for (const pricing of [member, afterHours]) {
      const sum = totalsRows(pricing, 'en')
        .filter((r) => r.kind !== 'total')
        .reduce((s, r) => s + r.cents, 0);
      expect(sum).toBe(pricing.totalCents);
    }
  });

  it('explains waived fees as notes, not rows', () => {
    expect(ruleNotes(member.appliedRules, 'en')).toEqual([
      {
        code: 'diagnostic_fee_waived_member',
        label: 'Diagnostic waived — Deep Freeze member',
        cents: 9900,
      },
    ]);
    expect(ruleNotes(afterHours.appliedRules, 'es').map((n) => n.label)).toEqual([
      'Diagnóstico sin cargo — trabajo aprobado',
    ]);
  });

  it('sums what a member saves', () => {
    expect(memberSavingsCents(member.appliedRules)).toBe(15200);
    expect(memberSavingsCents(afterHours.appliedRules)).toBe(0);
  });

  it('computes the owner margin ratio on the pre-tax total', () => {
    expect(marginRatio(afterHours)).toBeCloseTo(35000 / 44000);
    expect(marginRatio(member)).toBeNull();
  });

  it('finds the price range and the option to preselect', () => {
    const options = [
      { id: 'a', approved: false, recommended: false, pricing: member },
      { id: 'b', approved: false, recommended: true, pricing: afterHours },
    ];
    expect(optionTotalRange(options)).toEqual({ min: 45995, max: 51039 });
    expect(optionTotalRange([])).toBeNull();
    expect(defaultOptionId(options)).toBe('b');
    expect(defaultOptionId([{ ...options[0]!, approved: true }, options[1]!])).toBe('a');
    expect(defaultOptionId([])).toBeNull();
  });

  it('shortens the seal hash', () => {
    expect(shortHash('3F9A1C0B'.padEnd(60, '0') + '7D21')).toBe('3f9a1c0b…7d21');
    expect(shortHash('abc')).toBe('abc');
  });
});

describe('estimate builder inputs', () => {
  it.each([
    ['1', 1],
    ['1.5', 1.5],
    ['2,25', 2.25],
    [' 3 ', 3],
  ])('accepts quantity %j', (text, value) => expect(parseQuantity(text)).toBe(value));

  it.each(['0', '-1', '1.234', 'abc', '', '100000'])('rejects quantity %j', (text) =>
    expect(parseQuantity(text)).toBeNull(),
  );

  it('searches the price book in either language, ignoring accents', () => {
    const base = {
      description: null,
      descriptionEs: null,
      unit: 'each',
      unitPriceCents: 1,
      taxable: true,
      memberDiscountEligible: true,
      active: true,
      sortOrder: 0,
      createdAt: '',
      updatedAt: '',
      subcategory: null,
      partNumber: null,
    };
    const items = [
      {
        ...base,
        id: '1',
        code: 'CAP-DUAL',
        name: 'Dual run capacitor',
        nameEs: 'Cambio de capacitor doble',
        category: 'repair' as const,
      },
      {
        ...base,
        id: '2',
        code: 'DRAIN',
        name: 'Drain line flush',
        nameEs: 'Limpieza de línea de drenaje',
        category: 'drainage' as const,
      },
    ];
    expect(filterPriceBook(items, 'linea', 'all').map((i) => i.id)).toEqual(['2']);
    expect(filterPriceBook(items, 'cap-', 'all').map((i) => i.id)).toEqual(['1']);
    expect(filterPriceBook(items, '', 'drainage').map((i) => i.id)).toEqual(['2']);
    expect(itemName(items[0]!, 'es')).toBe('Cambio de capacitor doble');
    expect(itemName({ ...items[0]!, nameEs: null }, 'es')).toBe('Dual run capacitor');
  });
});

describe('quote-on-site lines', () => {
  const line = (over: Partial<EstimateLineDto>): EstimateLineDto => ({
    id: 'l1',
    optionId: 'o1',
    priceBookItemId: null,
    kind: 'labor',
    description: 'Compressor Replacement (quote on site)',
    quantity: 1,
    unitPriceCents: 0,
    taxable: false,
    memberDiscountEligible: true,
    sortOrder: 0,
    ...over,
  }) as EstimateLineDto;

  it('flags $0 lines that are not discounts', () => {
    const lines = [line({ id: 'a' }), line({ id: 'b', unitPriceCents: 145000 }), line({ id: 'c', kind: 'discount', unitPriceCents: 0 })];
    expect(unpricedLines({ lines }).map((l) => l.id)).toEqual(['a']);
    expect(unpricedLines({ lines: [] })).toEqual([]);
  });

  it('drops the "(quote on site)" hint from the customer-facing name in both languages', () => {
    expect(stripQuoteSuffix('Compressor Replacement (quote on site)')).toBe('Compressor Replacement');
    expect(stripQuoteSuffix('Cambio de compresor (Cotizar en sitio) ')).toBe('Cambio de compresor');
    expect(stripQuoteSuffix('Contactor 2-Pole')).toBe('Contactor 2-Pole');
    expect(stripQuoteSuffix('(quote on site)')).toBe('(quote on site)');
  });
});
