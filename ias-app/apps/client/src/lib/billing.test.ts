import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type InvoiceStatus } from '@ias/shared';
import {
  automaticLineName,
  billState,
  clockText,
  daysUntil,
  estimateAwaitsDecision,
  expiryLabel,
  expiryState,
  explainAppliedRule,
  hoursText,
  isPayable,
  memberSavingsCents,
  paymentMethodLabel,
  percentFromBps,
  ruleForLine,
  sortBills,
  totalOwedCents,
} from './billing';

describe('business hours in words', () => {
  it('groups weekdays with the same hours', () => {
    expect(hoursText(DEFAULT_SETTINGS.regularHours, 'en')).toBe('Monday to Friday, 8 AM–5 PM');
    expect(hoursText(DEFAULT_SETTINGS.officeHours, 'en')).toBe('Monday to Friday, 8 AM–5 PM; Saturday, 8 AM–3 PM');
    expect(hoursText(DEFAULT_SETTINGS.regularHours, 'es')).toBe('lunes a viernes, 8 a. m.–5 p. m.');
  });
  it('formats clock times', () => {
    expect(clockText('08:30', 'en')).toBe('8:30 AM');
    expect(clockText('12:00', 'en')).toBe('12 PM');
    expect(clockText('22:00', 'es')).toBe('10 p. m.');
  });
});

describe('plain-language fees and discounts', () => {
  it('explains each rule with the real amounts, in both languages', () => {
    expect(explainAppliedRule('diagnostic_fee_charged', 'en')).toContain('$99');
    expect(explainAppliedRule('after_hours_fee_charged', 'en')).toBe(
      'The visit was outside regular hours (Monday to Friday, 8 AM–5 PM), so the after-hours fee ($175) applies.',
    );
    expect(explainAppliedRule('member_discount_applied', 'es')).toBe('Ahorras un 10% en reparaciones por ser miembro de Deep Freeze.');
    expect(explainAppliedRule('after_hours_fee_waived_member_emergency', 'en')).toContain('first 30 days');
    expect(explainAppliedRule('diagnostic_fee_charged', 'en', { diagnosticFeeCents: 12500 })).toContain('$125');
  });
  it('names automatic lines and links them to their rule', () => {
    expect(automaticLineName('member_discount', 'es')).toBe('Descuento de miembro Deep Freeze');
    expect(automaticLineName('labor', 'en')).toBeNull();
    const rules = [{ code: 'member_discount_applied' as const }, { code: 'diagnostic_fee_charged' as const }];
    expect(ruleForLine('diagnostic_fee', rules)).toBe('diagnostic_fee_charged');
    expect(ruleForLine('member_discount', rules)).toBe('member_discount_applied');
    expect(ruleForLine('after_hours_fee', rules)).toBeNull();
  });
  it('turns basis points into a percentage', () => {
    expect(percentFromBps(700)).toBe('7%');
    expect(percentFromBps(725)).toBe('7.25%');
    expect(percentFromBps(1000)).toBe('10%');
  });
  it('adds up what a member saves', () => {
    expect(
      memberSavingsCents({
        automaticLines: [
          { kind: 'diagnostic_fee', description: '', amountCents: 9900, taxable: true },
          { kind: 'member_discount', description: '', amountCents: -5100, taxable: false },
        ],
      }),
    ).toBe(5100);
  });
});

type Bill = { id: string; status: InvoiceStatus; overdue: boolean; balanceCents: number; dueAt: string | null; issuedAt: string | null; createdAt: string };
const bill = (id: string, status: InvoiceStatus, extra: Partial<Bill> = {}): Bill => ({
  id,
  status,
  overdue: false,
  balanceCents: status === 'paid' || status === 'void' ? 0 : 10000,
  dueAt: null,
  issuedAt: '2026-11-01T15:00:00Z',
  createdAt: '2026-11-01T15:00:00Z',
  ...extra,
});

describe('bills', () => {
  it('knows the state of a bill', () => {
    expect(billState(bill('a', 'open'))).toBe('due');
    expect(billState(bill('a', 'open', { overdue: true }))).toBe('overdue');
    // Due on receipt: not "past due" until a day has gone by.
    const now = new Date('2026-12-01T12:00:00Z');
    expect(billState(bill('a', 'open', { overdue: true, dueAt: '2026-12-01T09:00:00Z' }), now)).toBe('due');
    expect(billState(bill('a', 'open', { overdue: true, dueAt: '2026-11-29T09:00:00Z' }), now)).toBe('overdue');
    expect(billState(bill('a', 'partially_paid'))).toBe('partial');
    expect(billState(bill('a', 'paid'))).toBe('paid');
    expect(billState(bill('a', 'void'))).toBe('void');
    expect(isPayable(bill('a', 'open', { balanceCents: 0 }))).toBe(false);
  });
  it('sorts unpaid first (overdue, then soonest due), paid newest first, void last', () => {
    const sorted = sortBills([
      bill('paid-old', 'paid', { issuedAt: '2026-01-01T00:00:00Z' }),
      bill('void', 'void'),
      bill('due-later', 'open', { dueAt: '2026-12-20T00:00:00Z' }),
      bill('paid-new', 'paid', { issuedAt: '2026-10-01T00:00:00Z' }),
      bill('due-soon', 'open', { dueAt: '2026-12-05T00:00:00Z' }),
      bill('overdue', 'open', { overdue: true, dueAt: '2026-11-01T00:00:00Z' }),
    ]).map((b) => b.id);
    expect(sorted).toEqual(['overdue', 'due-soon', 'due-later', 'paid-new', 'paid-old', 'void']);
    expect(totalOwedCents([bill('a', 'open'), bill('b', 'partially_paid', { balanceCents: 2500 }), bill('c', 'paid')])).toBe(12500);
  });
});

describe('estimates', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  it('awaits a decision only while sent/viewed and still valid', () => {
    expect(estimateAwaitsDecision({ status: 'sent', validUntil: '2026-12-31T00:00:00Z' }, now)).toBe(true);
    expect(estimateAwaitsDecision({ status: 'viewed', validUntil: null }, now)).toBe(true);
    expect(estimateAwaitsDecision({ status: 'viewed', validUntil: '2026-11-30T00:00:00Z' }, now)).toBe(false);
    expect(estimateAwaitsDecision({ status: 'approved', validUntil: null }, now)).toBe(false);
    expect(daysUntil('2026-12-04T12:00:00Z', now)).toBe(3);
    expect(daysUntil('2026-11-01T12:00:00Z', now)).toBe(0);
  });
});

describe('payment methods', () => {
  it('labels cards and bank accounts without full numbers', () => {
    expect(paymentMethodLabel({ type: 'card', brand: 'visa', last4: '4242' }, 'en')).toBe('Visa •••• 4242');
    expect(paymentMethodLabel({ type: 'card', brand: 'amex', last4: '0005' }, 'en')).toBe('American Express •••• 0005');
    expect(paymentMethodLabel({ type: 'us_bank_account', brand: null, last4: '6789', bankName: 'Chase' }, 'en')).toBe('Chase •••• 6789');
    expect(paymentMethodLabel({ type: 'us_bank_account', brand: null, last4: '6789' }, 'es')).toBe('Cuenta bancaria •••• 6789');
    expect(paymentMethodLabel({ type: 'cash', brand: null, last4: null }, 'es')).toBe('Efectivo');
  });
  it('knows when a card expires', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    expect(expiryLabel({ expMonth: 8, expYear: 2027 })).toBe('08/27');
    expect(expiryState({ expMonth: 8, expYear: 2027 }, now)).toBe('ok');
    expect(expiryState({ expMonth: 12, expYear: 2026 }, now)).toBe('soon');
    expect(expiryState({ expMonth: 11, expYear: 2026 }, now)).toBe('expired');
    expect(expiryState({ expMonth: null, expYear: null }, now)).toBeNull();
  });
});
