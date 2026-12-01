/**
 * Values for the automatic messages of payments and memberships: customer
 * name and language, localized amounts, dates and payment method labels, and
 * links into the client app.
 */
import { eq } from 'drizzle-orm';
import {
  formatMoney,
  type Language,
  type MembershipPlan,
  type PaymentMethodKind,
} from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import { customers } from '../../db/schema';
import { getSettings } from '../../lib/settings';

let configuredBaseUrl: string | null = null;

/** Set from the API config at startup; the worker falls back to the environment. */
export function setClientAppUrl(url: string): void {
  configuredBaseUrl = url.replace(/\/+$/, '');
}

export function clientLink(path: string): string {
  const base = (
    configuredBaseUrl ??
    process.env.PUBLIC_CLIENT_APP_URL ??
    'http://localhost:5173'
  ).replace(/\/+$/, '');
  return `${base}${path}`;
}

export interface MessageContext {
  customerName: string;
  language: Language;
  timezone: string;
}

export async function messageContext(db: DbOrTx, customerId: string): Promise<MessageContext> {
  const [customer] = await db
    .select({
      displayName: customers.displayName,
      firstName: customers.firstName,
      language: customers.language,
    })
    .from(customers)
    .where(eq(customers.id, customerId));
  const { timezone } = await getSettings(db);
  return {
    customerName: customer?.firstName || customer?.displayName || '',
    language: customer?.language ?? 'en',
    timezone,
  };
}

const LOCALES: Record<Language, string> = { en: 'en-US', es: 'es-US' };

export function money(ctx: MessageContext, cents: number): string {
  return formatMoney(cents, ctx.language);
}

export function dateText(ctx: MessageContext, instant: Date): string {
  return new Intl.DateTimeFormat(LOCALES[ctx.language], {
    timeZone: ctx.timezone,
    dateStyle: 'medium',
  }).format(instant);
}

/** A YYYY-MM-DD local date as text (no time zone shift). */
export function calendarDateText(ctx: MessageContext, date: string): string {
  return new Intl.DateTimeFormat(LOCALES[ctx.language], {
    timeZone: 'UTC',
    dateStyle: 'medium',
  }).format(new Date(`${date}T12:00:00Z`));
}

const METHOD_LABELS: Record<Language, Record<PaymentMethodKind, string>> = {
  en: {
    card: 'Card',
    us_bank_account: 'Bank account',
    cash: 'Cash',
    check: 'Check',
    other: 'Other',
  },
  es: {
    card: 'Tarjeta',
    us_bank_account: 'Cuenta bancaria',
    cash: 'Efectivo',
    check: 'Cheque',
    other: 'Otro',
  },
};

/** "Visa ending in 4242", "Tarjeta terminada en 4242", "Cash"... */
export function methodLabel(
  ctx: MessageContext,
  method: PaymentMethodKind,
  brand: string | null | undefined,
  last4: string | null | undefined,
): string {
  const base =
    brand && method === 'card'
      ? brand.charAt(0).toUpperCase() + brand.slice(1)
      : brand || METHOD_LABELS[ctx.language][method];
  if (!last4) return base;
  return ctx.language === 'es' ? `${base} terminada en ${last4}` : `${base} ending in ${last4}`;
}

const PLAN_NAMES: Record<MembershipPlan, string> = {
  deep_freeze: 'Deep Freeze',
  glacier: 'Glacier',
};

export function planName(plan: MembershipPlan): string {
  return PLAN_NAMES[plan];
}
