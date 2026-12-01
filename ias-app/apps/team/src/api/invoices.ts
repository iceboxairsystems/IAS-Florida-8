import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  InvoiceDto,
  InvoiceFromJobInput,
  InvoiceFromJobResult,
  InvoiceSummaryDto,
  OfflinePaymentInput,
  Page,
  RefundInput,
  RefundResponse,
  RepriceInvoiceInput,
  TeamPaymentDto,
} from '@ias/shared';
import { api } from '../lib/api';
import { usePaged } from './common';
import { dashboardKeys } from './dashboard';

export interface InvoiceFilters {
  q?: string;
  status?: InvoiceDto['status'];
  unpaid?: boolean;
  customerId?: string;
  jobId?: string;
  from?: string;
  to?: string;
}

export function useInvoiceList(filters: InvoiceFilters, enabled = true) {
  return usePaged<InvoiceSummaryDto>(
    ['invoices', 'list'],
    '/team/invoices',
    {
      q: filters.q || undefined,
      status: filters.status,
      unpaid: filters.unpaid ? 'true' : undefined,
      customerId: filters.customerId,
      jobId: filters.jobId,
      from: filters.from,
      to: filters.to,
    },
    { enabled },
  );
}

/** The invoice of a job (at most one), or null. */
export function useJobInvoice(jobId: string, enabled = true) {
  return useQuery({
    queryKey: ['invoices', 'job', jobId],
    queryFn: async () => (await api.get<Page<InvoiceSummaryDto>>('/team/invoices', { jobId, limit: 5 })).items.find((i) => i.status !== 'void') ?? null,
    enabled,
  });
}

export function useInvoice(id: string | undefined) {
  return useQuery({
    queryKey: ['invoices', 'detail', id],
    queryFn: () => api.get<InvoiceDto>(`/team/invoices/${id}`),
    enabled: Boolean(id),
  });
}

export function useInvoicePayments(invoiceId: string | undefined) {
  return useQuery({
    queryKey: ['payments', 'invoice', invoiceId],
    queryFn: () => api.get<Page<TeamPaymentDto>>('/team/payments', { invoiceId, limit: 50 }),
    enabled: Boolean(invoiceId),
  });
}

function useMoneyInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['invoices'] });
    void qc.invalidateQueries({ queryKey: ['payments'] });
    void qc.invalidateQueries({ queryKey: dashboardKeys.all });
    void qc.invalidateQueries({ queryKey: ['customers'] });
    void qc.invalidateQueries({ queryKey: ['reports'] });
  };
}

export function useInvoiceActions(id: string) {
  const invalidate = useMoneyInvalidate();
  const opts = { onSuccess: invalidate };
  return {
    issue: useMutation({ mutationFn: () => api.post<InvoiceDto>(`/team/invoices/${id}/issue`), ...opts }),
    send: useMutation({ mutationFn: () => api.post<InvoiceDto>(`/team/invoices/${id}/send`), ...opts }),
    reprice: useMutation({ mutationFn: (input: RepriceInvoiceInput) => api.post<InvoiceDto>(`/team/invoices/${id}/reprice`, input), ...opts }),
    void: useMutation({ mutationFn: (reason: string) => api.post<InvoiceDto>(`/team/invoices/${id}/void`, { reason }), ...opts }),
    recordOffline: useMutation({
      mutationFn: (input: OfflinePaymentInput) => api.post<TeamPaymentDto>(`/team/invoices/${id}/payments/offline`, input),
      ...opts,
    }),
  };
}

export function useRefund() {
  const invalidate = useMoneyInvalidate();
  return useMutation({
    mutationFn: ({ paymentId, input }: { paymentId: string; input: RefundInput }) =>
      api.post<RefundResponse>(`/team/payments/${paymentId}/refund`, input),
    onSuccess: invalidate,
  });
}

export function useInvoiceFromJob() {
  const invalidate = useMoneyInvalidate();
  return useMutation({
    mutationFn: ({ jobId, input }: { jobId: string; input: InvoiceFromJobInput }) =>
      api.post<InvoiceFromJobResult>(`/team/invoices/from-job/${jobId}`, input),
    onSuccess: invalidate,
  });
}

/** Starts a draft estimate (the estimates area takes over from /estimates/:id). */
export function useCreateEstimate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { jobId?: string; customerId?: string; propertyId?: string; title: string }) =>
      api.post<{ id: string }>('/team/estimates', input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['jobs'] });
      void qc.invalidateQueries({ queryKey: ['estimates'] });
    },
  });
}
