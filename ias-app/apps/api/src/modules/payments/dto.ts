/**
 * Response mappers for payments. Never return raw rows: they carry Stripe ids
 * and staff ids that customers don't need.
 */
import {
  PAYMENT_CHANNELS,
  type PaymentChannel,
  type PaymentDto,
  type SavedPaymentMethodDto,
  type TeamPaymentDto,
} from '@ias/shared';
import type { payments, savedPaymentMethods } from '../../db/schema';

type PaymentRow = typeof payments.$inferSelect;
type SavedMethodRow = typeof savedPaymentMethods.$inferSelect;

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

export function toPaymentChannel(value: string | null | undefined): PaymentChannel {
  return (PAYMENT_CHANNELS as readonly string[]).includes(value ?? '')
    ? (value as PaymentChannel)
    : 'offline';
}

export function toPaymentDto(row: PaymentRow, invoiceNumber: number | null): PaymentDto {
  return {
    id: row.id,
    invoiceId: row.invoiceId,
    invoiceNumber,
    membershipId: row.membershipId,
    method: row.method,
    channel: toPaymentChannel(row.channel),
    status: row.status,
    amountCents: row.amountCents,
    refundedCents: row.refundedCents,
    reference: row.reference,
    methodBrand: row.methodBrand,
    methodLast4: row.methodLast4,
    failureMessage: row.failureMessage,
    receivedAt: iso(row.receivedAt),
    createdAt: row.createdAt.toISOString(),
  };
}

export function toTeamPaymentDto(row: PaymentRow, invoiceNumber: number | null): TeamPaymentDto {
  return {
    ...toPaymentDto(row, invoiceNumber),
    customerId: row.customerId,
    receivedById: row.receivedById,
    stripePaymentIntentId: row.stripePaymentIntentId,
    stripeInvoiceId: row.stripeInvoiceId,
  };
}

export function toSavedPaymentMethodDto(
  row: SavedMethodRow,
  usedByMembership: boolean,
): SavedPaymentMethodDto {
  return {
    id: row.id,
    type: row.type,
    brand: row.brand,
    last4: row.last4,
    expMonth: row.expMonth,
    expYear: row.expYear,
    bankName: row.bankName,
    isDefault: row.isDefault,
    autopayEnabled: row.autopayEnabled,
    autopayAuthorizedAt: iso(row.autopayAuthorizedAt),
    usedByMembership,
    createdAt: row.createdAt.toISOString(),
  };
}
