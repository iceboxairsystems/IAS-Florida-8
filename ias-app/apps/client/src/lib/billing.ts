/**
 * Money and plain-language helpers for estimates, bills and payment methods.
 * Amounts are integer cents. Explanations are written for a homeowner, not an
 * accountant, in English and Spanish.
 */
import {
  DEFAULT_SETTINGS,
  formatMoney,
  type AppliedRuleCode,
  type EstimateOptionPricingDto,
  type EstimateStatus,
  type InvoiceStatus,
  type Language,
  type LineKind,
  type PaymentMethodKind,
  type WeeklyHours,
} from '@ias/shared';

// ---------------------------------------------------------------------------
// Business hours in words
// ---------------------------------------------------------------------------

const DAY_NAMES: Record<Language, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  es: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'],
};

/** "17:00" → "5 PM" / "5 p. m."; "08:30" → "8:30 AM". */
export function clockText(hhmm: string, language: Language): string {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  const suffix = language === 'es' ? (h < 12 ? 'a. m.' : 'p. m.') : h < 12 ? 'AM' : 'PM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${suffix}`;
}

/**
 * Weekly hours in words, grouping consecutive days with the same hours:
 * "Monday to Friday, 8 AM–5 PM" / "lunes a viernes, 8 a. m.–5 p. m.".
 */
export function hoursText(hours: WeeklyHours, language: Language): string {
  const groups: { from: number; to: number; open: string; close: string }[] = [];
  // Start the week on Monday (1) so Mon–Fri groups together.
  for (const day of [1, 2, 3, 4, 5, 6, 0]) {
    const h = hours[day];
    if (!h) continue;
    const last = groups[groups.length - 1];
    const prevDay = last ? (last.to === 6 ? 0 : last.to + 1) : -1;
    if (last && last.open === h.open && last.close === h.close && prevDay === day) last.to = day;
    else groups.push({ from: day, to: day, open: h.open, close: h.close });
  }
  const names = DAY_NAMES[language];
  const joiner = language === 'es' ? ' a ' : ' to ';
  return groups
    .map((g) => {
      const days = g.from === g.to ? names[g.from]! : `${names[g.from]}${joiner}${names[g.to]}`;
      return `${days}, ${clockText(g.open, language)}–${clockText(g.close, language)}`;
    })
    .join(language === 'es' ? '; ' : '; ');
}

// ---------------------------------------------------------------------------
// Automatic fees and discounts, explained
// ---------------------------------------------------------------------------

export interface RuleContext {
  diagnosticFeeCents?: number;
  afterHoursFeeCents?: number;
  memberRepairDiscountBps?: number;
  memberAfterHoursWaiverAfterDays?: number;
  regularHours?: WeeklyHours;
}

/**
 * One sentence that says why a fee or discount is (or isn't) on the bill.
 * `when: 'quote'` words it for an estimate (it will apply if approved).
 */
export function explainAppliedRule(
  code: AppliedRuleCode,
  language: Language,
  context: RuleContext = {},
  when: 'bill' | 'quote' = 'bill',
): string {
  const s = { ...DEFAULT_SETTINGS, ...context };
  const money = (cents: number) => formatMoney(cents, language).replace(/\.00$/, '');
  const pct = `${s.memberRepairDiscountBps / 100}%`;
  const hours = hoursText(s.regularHours, language);
  const en: Record<AppliedRuleCode, string> = {
    diagnostic_fee_charged: `The diagnostic visit (${money(s.diagnosticFeeCents)}) covers the trip and finding the problem. It's free when you approve the work and we complete it.`,
    diagnostic_fee_waived_work_completed: 'No diagnostic charge: you approved the work and we completed it.',
    diagnostic_fee_waived_member: 'No diagnostic charge: Deep Freeze members never pay it.',
    diagnostic_fee_waived_override: 'Our office took the diagnostic charge off.',
    after_hours_fee_charged: `The visit was outside regular hours (${hours}), so the after-hours fee (${money(s.afterHoursFeeCents)}) applies.`,
    after_hours_fee_waived_member_emergency: `No after-hours fee: Deep Freeze members don't pay it for emergencies after their first ${s.memberAfterHoursWaiverAfterDays} days.`,
    after_hours_fee_waived_override: 'Our office took the after-hours fee off.',
    member_discount_applied: `You save ${pct} on repairs as a Deep Freeze member.`,
    commercial_agreement_pricing: 'Prices follow your written commercial agreement.',
  };
  const es: Record<AppliedRuleCode, string> = {
    diagnostic_fee_charged: `La visita de diagnóstico (${money(s.diagnosticFeeCents)}) cubre el viaje y encontrar el problema. No se cobra si apruebas el trabajo y lo completamos.`,
    diagnostic_fee_waived_work_completed: 'Sin cargo de diagnóstico: aprobaste el trabajo y lo completamos.',
    diagnostic_fee_waived_member: 'Sin cargo de diagnóstico: los miembros de Deep Freeze nunca lo pagan.',
    diagnostic_fee_waived_override: 'Nuestra oficina quitó el cargo de diagnóstico.',
    after_hours_fee_charged: `La visita fue fuera del horario regular (${hours}), por eso aplica el cargo fuera de horario (${money(s.afterHoursFeeCents)}).`,
    after_hours_fee_waived_member_emergency: `Sin cargo fuera de horario: los miembros de Deep Freeze no lo pagan en emergencias después de sus primeros ${s.memberAfterHoursWaiverAfterDays} días.`,
    after_hours_fee_waived_override: 'Nuestra oficina quitó el cargo fuera de horario.',
    member_discount_applied: `Ahorras un ${pct} en reparaciones por ser miembro de Deep Freeze.`,
    commercial_agreement_pricing: 'Los precios siguen tu contrato comercial por escrito.',
  };
  if (when === 'quote') {
    en.diagnostic_fee_waived_work_completed = 'No diagnostic charge when you approve this work and we complete it.';
    es.diagnostic_fee_waived_work_completed = 'Sin cargo de diagnóstico si apruebas este trabajo y lo completamos.';
    en.diagnostic_fee_charged = `Includes the diagnostic visit (${money(s.diagnosticFeeCents)}).`;
    es.diagnostic_fee_charged = `Incluye la visita de diagnóstico (${money(s.diagnosticFeeCents)}).`;
  }
  return (language === 'es' ? es : en)[code];
}

/** Lines the pricing engine adds; the app explains them instead of just listing them. */
export const AUTOMATIC_KINDS: readonly LineKind[] = ['diagnostic_fee', 'after_hours_fee', 'member_discount'];

export function isAutomaticKind(kind: LineKind): boolean {
  return AUTOMATIC_KINDS.includes(kind);
}

/** Plain name for an automatic line. */
export function automaticLineName(kind: LineKind, language: Language): string | null {
  const names: Partial<Record<LineKind, Record<Language, string>>> = {
    diagnostic_fee: { en: 'Diagnostic visit', es: 'Visita de diagnóstico' },
    after_hours_fee: { en: 'After-hours service', es: 'Servicio fuera de horario' },
    member_discount: { en: 'Deep Freeze member discount', es: 'Descuento de miembro Deep Freeze' },
  };
  return names[kind]?.[language] ?? null;
}

/** Which applied rule explains an automatic line of this kind. */
export function ruleForLine(kind: LineKind, rules: { code: AppliedRuleCode }[]): AppliedRuleCode | null {
  const prefix = kind === 'diagnostic_fee' ? 'diagnostic_fee_' : kind === 'after_hours_fee' ? 'after_hours_fee_' : kind === 'member_discount' ? 'member_discount' : null;
  if (!prefix) return null;
  return rules.find((r) => r.code.startsWith(prefix))?.code ?? null;
}

/** "Sales tax (7%)" percentage text from basis points: 700 → "7%", 725 → "7.25%". */
export function percentFromBps(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`;
}

/** What the member saves on this option (positive cents), from the automatic discount line. */
export function memberSavingsCents(pricing: Pick<EstimateOptionPricingDto, 'automaticLines'>): number {
  return -pricing.automaticLines
    .filter((l) => l.kind === 'member_discount')
    .reduce((sum, l) => sum + l.amountCents, 0);
}

// ---------------------------------------------------------------------------
// Bills (invoices)
// ---------------------------------------------------------------------------

export type BillState = 'due' | 'overdue' | 'partial' | 'paid' | 'void' | 'draft';

/**
 * Bills "due on receipt" are flagged overdue by the API right after the visit;
 * we only call them past due once a full day has gone by.
 */
export function billState(
  invoice: { status: InvoiceStatus; overdue: boolean; balanceCents: number; dueAt?: string | null },
  now = new Date(),
): BillState {
  if (invoice.status === 'void') return 'void';
  if (invoice.status === 'draft') return 'draft';
  if (invoice.status === 'paid' || invoice.balanceCents <= 0) return 'paid';
  const graceOver = !invoice.dueAt || now.getTime() - Date.parse(invoice.dueAt) >= 86_400_000;
  if (invoice.overdue && graceOver) return 'overdue';
  if (invoice.status === 'partially_paid') return 'partial';
  return 'due';
}

export function isPayable(invoice: { status: InvoiceStatus; balanceCents: number }): boolean {
  return (invoice.status === 'open' || invoice.status === 'partially_paid') && invoice.balanceCents > 0;
}

const BILL_ORDER: Record<BillState, number> = { overdue: 0, due: 1, partial: 1, paid: 2, draft: 3, void: 4 };

/** Unpaid first (overdue, then soonest due), then paid newest first, void last. */
export function sortBills<
  T extends { status: InvoiceStatus; overdue: boolean; balanceCents: number; dueAt: string | null; issuedAt: string | null; createdAt: string },
>(bills: readonly T[]): T[] {
  const time = (v: string | null) => (v ? Date.parse(v) : Number.POSITIVE_INFINITY);
  return [...bills].sort((a, b) => {
    const sa = billState(a);
    const sb = billState(b);
    if (BILL_ORDER[sa] !== BILL_ORDER[sb]) return BILL_ORDER[sa] - BILL_ORDER[sb];
    if (isPayable(a)) return time(a.dueAt) - time(b.dueAt);
    return Date.parse(b.issuedAt ?? b.createdAt) - Date.parse(a.issuedAt ?? a.createdAt);
  });
}

/** Sum of what is still owed. */
export function totalOwedCents(bills: readonly { status: InvoiceStatus; balanceCents: number }[]): number {
  return bills.filter(isPayable).reduce((sum, b) => sum + b.balanceCents, 0);
}

// ---------------------------------------------------------------------------
// Estimates
// ---------------------------------------------------------------------------

/** The customer still has to decide. */
export function estimateAwaitsDecision(estimate: { status: EstimateStatus; validUntil: string | null }, now = new Date()): boolean {
  if (estimate.status !== 'sent' && estimate.status !== 'viewed') return false;
  return !estimate.validUntil || Date.parse(estimate.validUntil) > now.getTime();
}

/** Whole days until a date (0 = today or past). */
export function daysUntil(iso: string, now = new Date()): number {
  return Math.max(0, Math.ceil((Date.parse(iso) - now.getTime()) / 86_400_000));
}

// ---------------------------------------------------------------------------
// Payment methods
// ---------------------------------------------------------------------------

const BRANDS: Record<string, string> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'American Express',
  american_express: 'American Express',
  discover: 'Discover',
  diners: 'Diners Club',
  jcb: 'JCB',
  unionpay: 'UnionPay',
};

export interface MethodLike {
  type: PaymentMethodKind | string;
  brand: string | null;
  last4: string | null;
  bankName?: string | null;
  expMonth?: number | null;
  expYear?: number | null;
}

/** "Visa •••• 4242", "Chase •••• 6789", "Bank account •••• 6789". */
export function paymentMethodLabel(method: MethodLike, language: Language): string {
  const dots = method.last4 ? ` •••• ${method.last4}` : '';
  if (method.type === 'us_bank_account') {
    const bank = method.bankName?.trim() || (language === 'es' ? 'Cuenta bancaria' : 'Bank account');
    return `${bank}${dots}`;
  }
  if (method.type === 'card') {
    const brand = method.brand ? (BRANDS[method.brand.toLowerCase()] ?? capitalize(method.brand)) : language === 'es' ? 'Tarjeta' : 'Card';
    return `${brand}${dots}`;
  }
  const other: Record<string, Record<Language, string>> = {
    cash: { en: 'Cash', es: 'Efectivo' },
    check: { en: 'Check', es: 'Cheque' },
    other: { en: 'Other', es: 'Otro' },
  };
  return other[method.type]?.[language] ?? capitalize(method.type);
}

/** "08/27" or null. */
export function expiryLabel(method: Pick<MethodLike, 'expMonth' | 'expYear'>): string | null {
  if (!method.expMonth || !method.expYear) return null;
  return `${String(method.expMonth).padStart(2, '0')}/${String(method.expYear % 100).padStart(2, '0')}`;
}

/** A card expires at the end of its expiry month. "soon" = within 60 days. */
export function expiryState(method: Pick<MethodLike, 'expMonth' | 'expYear'>, now = new Date()): 'ok' | 'soon' | 'expired' | null {
  if (!method.expMonth || !method.expYear) return null;
  const end = Date.UTC(method.expYear, method.expMonth, 1); // first day of the next month
  if (now.getTime() >= end) return 'expired';
  if (end - now.getTime() <= 60 * 86_400_000) return 'soon';
  return 'ok';
}

function capitalize(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, ' ') : value;
}
