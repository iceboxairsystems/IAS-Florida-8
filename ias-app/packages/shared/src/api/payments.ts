/**
 * API contract: payments (Stripe card and bank payments, cash/check, refunds,
 * saved payment methods and autopay).
 *
 * Endpoints (all under /api/v1)
 * Portal (customer app)
 * - POST   /portal/invoices/:id/payment-intent     body PortalPaymentIntentInput  -> PaymentIntentResponse
 * - GET    /portal/payments                        -> Page<PaymentDto>
 * - POST   /portal/payment-methods/setup-intent    -> SetupIntentResponse
 * - POST   /portal/payment-methods/confirm         body ConfirmSetupInput -> SavedPaymentMethodDto
 * - GET    /portal/payment-methods                 -> { items: SavedPaymentMethodDto[] }
 * - DELETE /portal/payment-methods/:id             -> { ok: true }
 * - POST   /portal/autopay                         body AutopayInput -> { items: SavedPaymentMethodDto[] }
 * Team (staff app)
 * - POST   /team/invoices/:id/payment-intent       (payments.collect; technicians: their jobs only)
 * - POST   /team/invoices/:id/payments/offline     (payments.record_offline) body OfflinePaymentInput -> TeamPaymentDto
 * - POST   /team/payments/:id/refund               (payments.refund, owner) body RefundInput -> RefundResponse
 * - GET    /team/payments                          (payments.collect; technicians must pass invoiceId of their job)
 * - GET    /team/customers/:id/payment-methods     (customers.read)
 * - DELETE /team/customers/:id/payment-methods/:methodId (customers.write)
 * - POST   /team/customers/:id/autopay             (customers.write; can only turn autopay off)
 * Public
 * - POST   /webhooks/stripe                         (Stripe only; signature checked)
 *
 * Amounts always come from the database: the client never sends what to charge.
 * 503 `service_unavailable` means online payments aren't configured (cash/check still work).
 */
import { z } from 'zod';
import type { Language, PaymentMethodKind, PaymentStatus } from '../enums';
import { centsSchema, idSchema, pageQuerySchema } from './common';
import { PAYMENT_STATUSES } from '../enums';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Where a payment came from. */
export const PAYMENT_CHANNELS = ['portal', 'team', 'autopay', 'offline', 'membership'] as const;
export type PaymentChannel = (typeof PAYMENT_CHANNELS)[number];

/** Payments recorded by hand (no Stripe). */
export const OFFLINE_PAYMENT_METHODS = ['cash', 'check', 'other'] as const;
export type OfflinePaymentMethod = (typeof OFFLINE_PAYMENT_METHODS)[number];

/** Bump when the autopay authorization wording changes; customers then accept it again. */
export const AUTOPAY_TERMS_VERSION = '2026-11-30';

/** Card-on-file authorization shown next to the autopay switch (same wording as the website's Terms §5). */
export const AUTOPAY_AUTHORIZATION_TEXT: Record<Language, string> = {
  en: 'Yes, turn on autopay. IAS Florida LLC may charge my saved card or bank account for the balance on work I approve, once the work is done, unless I pay another way first. I get an emailed receipt for every charge, and I can turn it off anytime.',
  es: 'Sí, activar el cobro automático. IAS Florida LLC puede cobrar a mi tarjeta o cuenta bancaria guardada el saldo del trabajo que apruebe, una vez terminado, salvo que pague antes de otra forma. Recibo un recibo por correo de cada cobro y puedo desactivarlo cuando quiera.',
};

/** Client app screens that payment and membership messages link to. */
export const BILLING_CLIENT_PATHS = {
  invoice: (invoiceId: string) => `/invoices/${invoiceId}`,
  payments: '/payments',
  paymentMethods: '/payment-methods',
  membership: (membershipId: string) => `/memberships/${membershipId}`,
} as const;

/** Retries after a failed autopay charge, in days (then the customer is told it failed). */
export const AUTOPAY_RETRY_DELAYS_DAYS = [1, 3, 5] as const;

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/** Optional: pay with one of the customer's saved methods (else the app collects a new card/bank). */
export const portalPaymentIntentSchema = z
  .object({ savedPaymentMethodId: idSchema.optional() })
  .strict();
export type PortalPaymentIntentInput = z.infer<typeof portalPaymentIntentSchema>;

/** Technician / office card payment on site. No amount: the server charges the current balance. */
export const teamPaymentIntentSchema = z.object({}).strict();
export type TeamPaymentIntentInput = z.infer<typeof teamPaymentIntentSchema>;

export const offlinePaymentSchema = z
  .object({
    method: z.enum(OFFLINE_PAYMENT_METHODS),
    /** At most the invoice balance. */
    amountCents: centsSchema.min(1, 'Enter an amount'),
    /** Check number (required for checks) or a short note. */
    reference: z.string().trim().max(120).optional(),
  })
  .strict()
  .refine((v) => v.method !== 'check' || Boolean(v.reference), {
    message: 'Enter the check number',
    path: ['reference'],
  });
export type OfflinePaymentInput = z.infer<typeof offlinePaymentSchema>;

/** GET /portal/payments: the customer's payments, optionally those of one invoice. */
export const portalPaymentListQuerySchema = pageQuerySchema.extend({ invoiceId: idSchema.optional() });
export type PortalPaymentListQuery = z.infer<typeof portalPaymentListQuerySchema>;

export const refundSchema = z
  .object({
    /** Defaults to everything not yet refunded. */
    amountCents: centsSchema.min(1, 'Enter an amount').optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();
export type RefundInput = z.infer<typeof refundSchema>;

/** After stripe.confirmSetup() in the app: save the new card/bank without waiting for the webhook. */
export const confirmSetupSchema = z
  .object({
    setupIntentId: z
      .string()
      .regex(/^seti_[A-Za-z0-9]+$/, 'Invalid setup id')
      .max(100),
  })
  .strict();
export type ConfirmSetupInput = z.infer<typeof confirmSetupSchema>;

export const autopaySchema = z
  .object({
    paymentMethodId: idSchema,
    enabled: z.boolean(),
    /** Required (true) when turning autopay on: the card-on-file authorization. */
    acceptTerms: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.enabled && value.acceptTerms !== true) {
      ctx.addIssue({
        code: 'custom',
        path: ['acceptTerms'],
        message: 'Please accept the autopay authorization',
      });
    }
  });
export type AutopayInput = z.infer<typeof autopaySchema>;

/** Office can only turn autopay off for a customer (turning it on needs the customer's own authorization). */
export const teamAutopaySchema = z
  .object({ paymentMethodId: idSchema, enabled: z.literal(false) })
  .strict();
export type TeamAutopayInput = z.infer<typeof teamAutopaySchema>;

export const paymentListQuerySchema = pageQuerySchema.extend({
  invoiceId: idSchema.optional(),
  customerId: idSchema.optional(),
  membershipId: idSchema.optional(),
  status: z.enum(PAYMENT_STATUSES).optional(),
});
export type PaymentListQuery = z.infer<typeof paymentListQuerySchema>;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export interface PaymentDto {
  id: string;
  invoiceId: string | null;
  /** INV number (1001...) when the payment is for an invoice. */
  invoiceNumber: number | null;
  membershipId: string | null;
  method: PaymentMethodKind;
  channel: PaymentChannel;
  status: PaymentStatus;
  amountCents: number;
  refundedCents: number;
  /** Check number or note. */
  reference: string | null;
  /** Card brand (visa, mastercard...) or bank name, when known. */
  methodBrand: string | null;
  /** Last 4 digits of the card or account, when known. */
  methodLast4: string | null;
  /** Why it failed (safe to show). */
  failureMessage: string | null;
  receivedAt: string | null;
  createdAt: string;
}

export interface TeamPaymentDto extends PaymentDto {
  customerId: string;
  receivedById: string | null;
  /** For looking the payment up in the Stripe dashboard. */
  stripePaymentIntentId: string | null;
  stripeInvoiceId: string | null;
}

export interface PaymentIntentResponse {
  paymentId: string;
  /** Pass to Stripe.js confirmPayment(). */
  clientSecret: string;
  publishableKey: string;
  amountCents: number;
  currency: 'usd';
  paymentMethodTypes: string[];
}

export interface SetupIntentResponse {
  setupIntentId: string;
  clientSecret: string;
  publishableKey: string;
}

/** Never contains full numbers: brand, last 4 and expiry only. */
export interface SavedPaymentMethodDto {
  id: string;
  type: PaymentMethodKind;
  brand: string | null;
  last4: string | null;
  expMonth: number | null;
  expYear: number | null;
  bankName: string | null;
  isDefault: boolean;
  autopayEnabled: boolean;
  autopayAuthorizedAt: string | null;
  /** True when it pays an active membership (can't be removed until another method replaces it). */
  usedByMembership: boolean;
  createdAt: string;
}

export interface RefundResponse {
  payment: TeamPaymentDto;
  refund: {
    amountCents: number;
    /** Stripe refunds are confirmed by webhook; cash/check refunds are recorded at once. */
    status: 'pending' | 'succeeded' | 'failed';
  };
}
