import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  PortalEquipmentDetailDto,
  PortalHomeDto,
  PortalMeDto,
  PortalMeUpdateInput,
  PortalPropertyCreateInput,
  PortalPropertyDto,
} from '@ias/shared';
import { api } from '../lib/api';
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
