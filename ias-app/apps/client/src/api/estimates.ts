import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EstimateDto, EstimateSummaryDto, SignEstimateInput } from '@ias/shared';
import { api } from '../lib/api';
import { qk } from './keys';
import { usePaged } from './paged';

export function useEstimates(query: { status?: string } = {}) {
  return usePaged<EstimateSummaryDto>(qk.estimates, '/portal/estimates', query);
}

export function useEstimate(id: string | undefined) {
  return useQuery({
    queryKey: qk.estimate(id ?? ''),
    queryFn: () => api.get<EstimateDto>(`/portal/estimates/${id}`),
    enabled: Boolean(id),
  });
}

function useEstimateMutation<I>(fn: (input: I) => Promise<EstimateDto>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (estimate) => {
      qc.setQueryData(qk.estimate(estimate.id), estimate);
      void qc.invalidateQueries({ queryKey: qk.estimates });
      void qc.invalidateQueries({ queryKey: qk.home });
    },
  });
}

export function useSignEstimate(id: string) {
  return useEstimateMutation((input: SignEstimateInput) => api.post<EstimateDto>(`/portal/estimates/${id}/sign`, input));
}

export function useDeclineEstimate(id: string) {
  return useEstimateMutation((reason: string | null) =>
    api.post<EstimateDto>(`/portal/estimates/${id}/decline`, { reason: reason?.trim() || null }),
  );
}
