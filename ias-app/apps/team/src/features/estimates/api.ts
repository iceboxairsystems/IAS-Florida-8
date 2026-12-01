/**
 * TanStack Query hooks for estimates (builder, list, signing) and the price
 * book. Every estimate mutation returns the whole estimate with the totals the
 * API recomputed, so the cache is simply replaced with the answer.
 */
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateEstimateInput,
  CreateEstimateLineInput,
  CustomerListItemDto,
  EstimateDto,
  EstimateStatus,
  EstimateSummaryDto,
  Page,
  PriceBookItemDto,
  PropertyDto,
  SignEstimateInput,
  UpdateEstimateInput,
  UpdateEstimateLineInput,
} from '@ias/shared';
import { useAuth } from '../../auth/AuthProvider';
import { api } from '../../lib/api';
import { openSignedFile } from '../../lib/signedUrls';

export const estimateKeys = {
  all: ['estimates'] as const,
  lists: ['estimates', 'list'] as const,
  list: (filters: EstimateFilters) => ['estimates', 'list', filters] as const,
  detail: (id: string) => ['estimates', 'detail', id] as const,
  pricebook: ['pricebook', 'all'] as const,
};

export interface EstimateFilters {
  status?: EstimateStatus[];
  q?: string;
  jobId?: string;
  customerId?: string;
}

// ---------------------------------------------------------------------------
// Signed-in person
// ---------------------------------------------------------------------------

/** Costs and margins are shown only to the owner (the API leaves them out for everyone else anyway). */
export function useIsOwner(): boolean {
  return useAuth().who?.role === 'owner';
}

export function useIsTechnician(): boolean {
  return useAuth().who?.role === 'technician';
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export function useEstimate(id: string | undefined) {
  return useQuery({
    queryKey: estimateKeys.detail(id ?? ''),
    queryFn: () => api.get<EstimateDto>(`/team/estimates/${id}`),
    enabled: Boolean(id),
  });
}

export function useEstimateList(filters: EstimateFilters) {
  return useInfiniteQuery({
    queryKey: estimateKeys.list(filters),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.get<Page<EstimateSummaryDto>>('/team/estimates', {
        status: filters.status?.length ? filters.status.join(',') : undefined,
        q: filters.q || undefined,
        jobId: filters.jobId,
        customerId: filters.customerId,
        cursor: pageParam,
        limit: 20,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** The whole active price book (~288 items), cached: technicians search it many times a day. */
export function usePriceBook() {
  return useQuery({
    queryKey: estimateKeys.pricebook,
    queryFn: async () => {
      const items: PriceBookItemDto[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 10; page++) {
        const res = await api.get<Page<PriceBookItemDto>>('/team/pricebook', {
          limit: 500,
          cursor,
        });
        items.push(...res.items);
        if (!res.nextCursor) break;
        cursor = res.nextCursor;
      }
      return items;
    },
    staleTime: 30 * 60_000,
    gcTime: 24 * 60 * 60_000,
  });
}

export function searchCustomers(q: string, signal: AbortSignal): Promise<CustomerListItemDto[]> {
  void signal;
  return api
    .get<Page<CustomerListItemDto>>('/team/customers', { q, limit: 10 })
    .then((p) => p.items);
}

export function useCustomerProperties(customerId: string | null) {
  return useQuery({
    queryKey: ['customers', customerId, 'properties'],
    queryFn: () => api.get<{ items: PropertyDto[] }>(`/team/customers/${customerId}/properties`),
    enabled: Boolean(customerId),
  });
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

/** Wraps an estimate request: the answer replaces the cached estimate. */
function useEstimateMutation<V>(id: string, request: (vars: V) => Promise<EstimateDto>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: (estimate) => {
      qc.setQueryData(estimateKeys.detail(id), estimate);
      void qc.invalidateQueries({ queryKey: estimateKeys.lists });
      if (estimate.jobId)
        void qc.invalidateQueries({ queryKey: ['field', 'job', estimate.jobId], exact: true });
    },
  });
}

export function useCreateEstimate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateEstimateInput) => api.post<EstimateDto>('/team/estimates', input),
    onSuccess: (estimate) => {
      qc.setQueryData(estimateKeys.detail(estimate.id), estimate);
      void qc.invalidateQueries({ queryKey: estimateKeys.lists });
      if (estimate.jobId)
        void qc.invalidateQueries({ queryKey: ['field', 'job', estimate.jobId], exact: true });
    },
  });
}

export function useUpdateEstimate(id: string) {
  return useEstimateMutation(id, (input: UpdateEstimateInput) =>
    api.patch<EstimateDto>(`/team/estimates/${id}`, input),
  );
}

export function useAddOption(id: string) {
  return useEstimateMutation(
    id,
    (input: { name: string; description?: string | null; recommended?: boolean }) =>
      api.post<EstimateDto>(`/team/estimates/${id}/options`, input),
  );
}

export function useUpdateOption(id: string) {
  return useEstimateMutation(
    id,
    ({ optionId, ...input }: { optionId: string; name?: string; description?: string | null }) =>
      api.patch<EstimateDto>(`/team/estimates/${id}/options/${optionId}`, input),
  );
}

export function useDeleteOption(id: string) {
  return useEstimateMutation(id, (optionId: string) =>
    api.delete<EstimateDto>(`/team/estimates/${id}/options/${optionId}`),
  );
}

export function useDuplicateOption(id: string) {
  return useEstimateMutation(id, (optionId: string) =>
    api.post<EstimateDto>(`/team/estimates/${id}/options/${optionId}/duplicate`),
  );
}

export function useRecommendOption(id: string) {
  return useEstimateMutation(id, (optionId: string) =>
    api.post<EstimateDto>(`/team/estimates/${id}/options/${optionId}/recommend`),
  );
}

export function useReorderOptions(id: string) {
  return useEstimateMutation(id, (ids: string[]) =>
    api.post<EstimateDto>(`/team/estimates/${id}/options/reorder`, { ids }),
  );
}

export function useAddLine(id: string) {
  return useEstimateMutation(
    id,
    ({ optionId, input }: { optionId: string; input: CreateEstimateLineInput }) =>
      api.post<EstimateDto>(`/team/estimates/${id}/options/${optionId}/lines`, input),
  );
}

export function useUpdateLine(id: string) {
  return useEstimateMutation(
    id,
    ({ lineId, input }: { lineId: string; input: UpdateEstimateLineInput }) =>
      api.patch<EstimateDto>(`/team/estimates/${id}/lines/${lineId}`, input),
  );
}

export function useDeleteLine(id: string) {
  return useEstimateMutation(id, (lineId: string) =>
    api.delete<EstimateDto>(`/team/estimates/${id}/lines/${lineId}`),
  );
}

export function useSendEstimate(id: string) {
  return useEstimateMutation(id, () => api.post<EstimateDto>(`/team/estimates/${id}/send`));
}

export function useVoidEstimate(id: string) {
  return useEstimateMutation(id, (reason: string | null) =>
    api.post<EstimateDto>(`/team/estimates/${id}/void`, { reason }),
  );
}

export function useDeclineEstimate(id: string) {
  return useEstimateMutation(id, (reason: string | null) =>
    api.post<EstimateDto>(`/team/estimates/${id}/decline`, { reason }),
  );
}

export function useDuplicateEstimate(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<EstimateDto>(`/team/estimates/${id}/duplicate`),
    onSuccess: (copy) => {
      qc.setQueryData(estimateKeys.detail(copy.id), copy);
      void qc.invalidateQueries({ queryKey: estimateKeys.lists });
    },
  });
}

export function useSignEstimate(id: string) {
  return useEstimateMutation(id, (input: SignEstimateInput) =>
    api.post<EstimateDto>(`/team/estimates/${id}/sign`, input),
  );
}

/** Opens the estimate PDF (new tab on the web, system browser in the app) through a signed link. */
export function openEstimatePdf(id: string, lang?: 'en' | 'es'): Promise<void> {
  return openSignedFile({ kind: 'estimate_pdf', id, lang });
}
