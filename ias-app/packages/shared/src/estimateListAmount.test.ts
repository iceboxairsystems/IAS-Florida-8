import { describe, expect, it } from 'vitest';
import { estimateListAmount } from './api/estimates';

const base = {
  approvedTotalCents: null,
  optionCount: 1,
  minSubtotalCents: 14900,
  maxSubtotalCents: 14900,
};

describe('estimate list amount', () => {
  it('shows the total the estimate shows, not the lines subtotal (E-1003: $149 + $175 fee - $14.90 member discount)', () => {
    expect(estimateListAmount({ ...base, minTotalCents: 30910, maxTotalCents: 30910 })).toEqual({
      cents: 30910,
      from: false,
      subtotal: false,
    });
  });

  it('shows the approved total once signed', () => {
    expect(
      estimateListAmount({
        ...base,
        approvedTotalCents: 30910,
        minTotalCents: 30910,
        maxTotalCents: 30910,
      }),
    ).toEqual({ cents: 30910, from: false, subtotal: false });
  });

  it('reads "From" the lowest total when the options differ', () => {
    expect(
      estimateListAmount({
        ...base,
        optionCount: 2,
        maxSubtotalCents: 29800,
        minTotalCents: 30910,
        maxTotalCents: 44320,
      }),
    ).toEqual({ cents: 30910, from: true, subtotal: false });
    expect(
      estimateListAmount({ ...base, optionCount: 2, minTotalCents: 30910, maxTotalCents: 30910 }),
    ).toEqual({ cents: 30910, from: false, subtotal: false });
  });

  it('falls back to the subtotal, flagged so the row labels it, when no total is known', () => {
    expect(estimateListAmount({ ...base, minTotalCents: null, maxTotalCents: null })).toEqual({
      cents: 14900,
      from: false,
      subtotal: true,
    });
    expect(
      estimateListAmount({
        ...base,
        optionCount: 2,
        maxSubtotalCents: 29800,
        minTotalCents: null,
        maxTotalCents: null,
      }),
    ).toEqual({ cents: 14900, from: true, subtotal: true });
  });
});
