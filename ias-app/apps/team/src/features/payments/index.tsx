/**
 * Collecting payments in IAS Team (card on the device through Stripe,
 * or cash/check recorded). Owner: technician-app agent. Used by the field
 * screens and by the office invoice page.
 */
import type { ReactElement } from 'react';

export interface CollectPaymentDialogProps {
  invoiceId: string;
  open: boolean;
  onClose: () => void;
  /** Called after a payment succeeded or was recorded. */
  onPaid?: () => void;
}

/** Placeholder until the technician-app agent implements it; keep the props. */
export function CollectPaymentDialog(_props: CollectPaymentDialogProps): ReactElement | null {
  return null;
}

export const paymentsDictionaries: { en: Record<string, string>; es: Record<string, string> } = { en: {}, es: {} };
