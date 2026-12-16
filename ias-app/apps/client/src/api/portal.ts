import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  PortalEquipmentDetailDto,
  PortalHomeDto,
  PortalMeDto,
  PortalMeUpdateInput,
  PortalPropertyCreateInput,
  PortalPropertyDto,
  PortalQrLookupDto,
} from '@ias/shared';
import { api, isRetryable } from '../lib/api';
import { qk } from './keys';

export function usePortalMe(enabled = true) {
  return useQuery({ queryKey: qk.me, queryFn: () => api.get<PortalMeDto>('/portal/me'), enabled, staleTime: 5 * 60_000 });
}

export function useUpdateMe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PortalMeUpdateInput) => api.patch<PortalMeDto>('/portal/me', input),
    onSuccess: (me) => qc.setQueryData(qk.me, me),
  });
}

export function useHome() {
  return useQuery({ queryKey: qk.home, queryFn: () => api.get<PortalHomeDto>('/portal/home'), refetchInterval: 60_000 });
}

export function useProperties() {
  return useQuery({
    queryKey: qk.properties,
    queryFn: async () => (await api.get<{ items: PortalPropertyDto[] }>('/portal/properties')).items,
    staleTime: 5 * 60_000,
  });
}

export function useCreateProperty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PortalPropertyCreateInput) => api.post<PortalPropertyDto>('/portal/properties', input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.properties });
      void qc.invalidateQueries({ queryKey: qk.home });
    },
  });
}

export function useEquipment(id: string | undefined) {
  return useQuery({
    queryKey: qk.equipment(id ?? ''),
    queryFn: () => api.get<PortalEquipmentDetailDto>(`/portal/equipment/${id}`),
    enabled: Boolean(id),
  });
}

/**
 * GET /qr/:token/landing (public, no session; `QrLandingDto` in @ias/shared):
 * the links a sticker offers before sign-in. Today that is `staffUrl`, the same
 * sticker in IAS Team (PUBLIC_TEAM_APP_URL + /q/ + token) for a technician who
 * scanned it with their own phone. Pure string work on the API: it says nothing
 * about whether the code exists. The landing shows nothing when there is no answer.
 */
export interface PublicQrLandingDto {
  token?: string;
  staffUrl?: string | null;
}
export const PUBLIC_QR_LANDING_PATH = (token: string): string => `/qr/${encodeURIComponent(token)}/landing`;

export function usePublicQrLanding(token: string | null) {
  return useQuery({
    queryKey: ['qr-landing', token ?? ''],
    queryFn: () => api.get<PublicQrLandingDto>(PUBLIC_QR_LANDING_PATH(token ?? '')),
    enabled: Boolean(token),
    retry: false,
    staleTime: 10 * 60_000,
  });
}

/** The signed-in customer's unit behind a scanned sticker (404 when it isn't theirs or doesn't exist). */
export function useQrLookup(token: string | null) {
  return useQuery({
    queryKey: ['portal', 'qr', token ?? ''],
    queryFn: () => api.get<PortalQrLookupDto>(`/portal/qr/${encodeURIComponent(token ?? '')}`),
    enabled: Boolean(token),
    retry: (count, error) => count < 2 && isRetryable(error),
    staleTime: 5 * 60_000,
  });
}
