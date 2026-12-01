/**
 * Collecting payments in IAS Team (card on the device through Stripe,
 * or cash/check recorded). Owner: technician-app agent. Used by the field
 * screens and by the office invoice page.
 */
export interface CollectPaymentDialogProps {
  invoiceId: string;
  open: boolean;
  onClose: () => void;
  /** Called after a payment succeeded or was recorded. */
  onPaid?: () => void;
}

export { CollectPaymentDialog } from './CollectPaymentDialog';
export { InvoicePanel } from './InvoicePanel';
export { paymentsDictionaries } from './i18n';
