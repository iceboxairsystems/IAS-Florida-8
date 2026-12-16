import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  PortalServiceRequestCreateInput,
  PortalServiceRequestDto,
  PortalVisitDetailDto,
  PortalVisitDto,
} from '@ias/shared';
import { api } from '../lib/api';
import type { PreferredTimeSlot } from '../lib/preferredTimes';
import { visitRefreshMs } from '../lib/visits';
import { qk } from './keys';
import { usePaged } from './paged';

export function useVisits(scope: 'upcoming' | 'past', options: { enabled?: boolean; live?: boolean } = {}) {
  return usePaged<PortalVisitDto>(qk.visits(scope), '/portal/visits', { scope }, {
    enabled: options.enabled ?? true,
    refetchInterval: options.live ? 30_000 : false,
  });
}

export function useVisit(id: string | undefined) {
  return useQuery({
    queryKey: qk.visit(id ?? ''),
    queryFn: () => api.get<PortalVisitDetailDto>(`/portal/visits/${id}`),
    enabled: Boolean(id),
    refetchInterval: (query) => visitRefreshMs(query.state.data?.status),
  });
}

export function useRequests() {
  return usePaged<PortalServiceRequestDto>(qk.requests, '/portal/requests');
}

/**
 * What the app sends: the shared input plus the stable time choices and the note
 * as separate fields (the newer API stores those; older versions only read
 * `preferredTimes`, which carries the same keys and note in one text).
 */
export type CreateRequestInput = PortalServiceRequestCreateInput & {
  preferredTimeSlots?: PreferredTimeSlot[];
  preferredTimesNote?: string;
};

export function useCreateRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateRequestInput) => api.post<PortalServiceRequestDto>('/portal/requests', input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.requests });
      void qc.invalidateQueries({ queryKey: qk.home });
    },
  });
}

export function useCancelRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<PortalServiceRequestDto>(`/portal/requests/${id}/cancel`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.requests });
      void qc.invalidateQueries({ queryKey: qk.home });
    },
  });
}
