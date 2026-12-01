import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { InvoiceDto, OfflinePaymentInput, PaymentIntentResponse, TeamPaymentDto } from '@ias/shared';
import { api } from '../../lib/api';

export const invoiceKeys = {
  all: ['invoices'] as const,
  detail: (id: string) => ['invoices', 'detail', id] as const,
};

export function useInvoice(id: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: invoiceKeys.detail(id ?? ''),
    queryFn: () => api.get<InvoiceDto>(`/team/invoices/${id}`),
    enabled: Boolean(id) && enabled,
  });
}

/** The server decides the amount (the current balance); the app never sends what to charge. */
export function createPaymentIntent(invoiceId: string, idempotencyKey: string): Promise<PaymentIntentResponse> {
  return api.post<PaymentIntentResponse>(`/team/invoices/${invoiceId}/payment-intent`, {}, { idempotencyKey });
}

/** Refreshes everything that shows this invoice's balance (office lists, the job's invoice tab). */
export function useRefreshAfterPayment() {
  const qc = useQueryClient();
  return (invoiceId: string) => {
    void qc.invalidateQueries({ queryKey: invoiceKeys.detail(invoiceId) });
    void qc.invalidateQueries({ queryKey: invoiceKeys.all });
    void qc.invalidateQueries({ queryKey: ['field'] });
    void qc.invalidateQueries({ queryKey: ['payments'] });
  };
}

export function useRecordOfflinePayment(invoiceId: string) {
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: OfflinePaymentInput; idempotencyKey: string }) =>
      api.post<TeamPaymentDto>(`/team/invoices/${invoiceId}/payments/offline`, input, { idempotencyKey }),
  });
}
