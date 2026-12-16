import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AutopayInput,
  InvoiceDto,
  InvoiceSummaryDto,
  PaymentDto,
  PaymentIntentResponse,
  SavedPaymentMethodDto,
  SetupIntentResponse,
} from '@ias/shared';
import { api } from '../lib/api';
import { qk } from './keys';
import { usePaged } from './paged';

export function useInvoices() {
  return usePaged<InvoiceSummaryDto>(qk.invoices, '/portal/invoices');
}

export function useInvoice(id: string | undefined, options: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: qk.invoice(id ?? ''),
    queryFn: () => api.get<InvoiceDto>(`/portal/invoices/${id}`),
    enabled: Boolean(id),
    refetchInterval: (query) => (options.poll && query.state.data?.status !== 'paid' ? 4_000 : false),
  });
}

/** The customer's payments, newest first; `invoiceId` narrows them to one invoice's. */
export function usePayments(filter: { invoiceId?: string } = {}) {
  return usePaged<PaymentDto>(qk.payments, '/portal/payments', { limit: 50, ...filter });
}

/** Creates (or reuses) the Stripe PaymentIntent for the invoice's current balance. */
export function usePaymentIntent(invoiceId: string) {
  return useMutation({
    mutationFn: (savedPaymentMethodId?: string) =>
      api.post<PaymentIntentResponse>(
        `/portal/invoices/${invoiceId}/payment-intent`,
        savedPaymentMethodId ? { savedPaymentMethodId } : {},
      ),
  });
}

/** After a payment: refresh everything that shows balances. */
export function useRefreshBilling() {
  const qc = useQueryClient();
  return useCallback(
    (invoiceId?: string) => {
      if (invoiceId) void qc.invalidateQueries({ queryKey: qk.invoice(invoiceId) });
      void qc.invalidateQueries({ queryKey: qk.invoices });
      void qc.invalidateQueries({ queryKey: qk.payments });
      void qc.invalidateQueries({ queryKey: qk.home });
    },
    [qc],
  );
}

export function usePaymentMethods() {
  return useQuery({
    queryKey: qk.paymentMethods,
    queryFn: async () => (await api.get<{ items: SavedPaymentMethodDto[] }>('/portal/payment-methods')).items,
  });
}

export function useSetupIntent() {
  return useMutation({ mutationFn: () => api.post<SetupIntentResponse>('/portal/payment-methods/setup-intent') });
}

export function useConfirmSetup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (setupIntentId: string) => api.post<SavedPaymentMethodDto>('/portal/payment-methods/confirm', { setupIntentId }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.paymentMethods }),
  });
}

export function useRemovePaymentMethod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<{ ok: true }>(`/portal/payment-methods/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.paymentMethods }),
  });
}

export function useAutopay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AutopayInput) => api.post<{ items: SavedPaymentMethodDto[] }>('/portal/autopay', input),
    onSuccess: (result) => qc.setQueryData(qk.paymentMethods, result.items),
  });
}
