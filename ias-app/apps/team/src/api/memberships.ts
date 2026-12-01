import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  GlacierCreateInput,
  GlacierUpdateInput,
  MaintenanceDueDto,
  MembershipPlan,
  MembershipStatus,
  TeamCancelMembershipInput,
  TeamDeepFreezeSignupInput,
  TeamMembershipDto,
} from '@ias/shared';
import { api } from '../lib/api';
import { usePaged } from './common';

export function useMembershipList(filters: { plan?: MembershipPlan; status?: MembershipStatus; customerId?: string }) {
  return usePaged<TeamMembershipDto>(['memberships', 'list'], '/team/memberships', { plan: filters.plan, status: filters.status, customerId: filters.customerId });
}

export function useMembership(id: string | undefined) {
  return useQuery({
    queryKey: ['memberships', 'detail', id],
    queryFn: () => api.get<TeamMembershipDto>(`/team/memberships/${id}`),
    enabled: Boolean(id),
  });
}

export function useMaintenanceDue(days: number) {
  return useQuery({
    queryKey: ['memberships', 'due', days],
    queryFn: () => api.get<{ items: MaintenanceDueDto[] }>('/team/memberships/maintenance-due', { days }),
  });
}

export function useMembershipActions() {
  const qc = useQueryClient();
  const onSuccess = () => {
    void qc.invalidateQueries({ queryKey: ['memberships'] });
    void qc.invalidateQueries({ queryKey: ['customers'] });
  };
  return {
    deepFreeze: useMutation({ mutationFn: (input: TeamDeepFreezeSignupInput) => api.post<TeamMembershipDto>('/team/memberships/deep-freeze', input), onSuccess }),
    glacier: useMutation({ mutationFn: (input: GlacierCreateInput) => api.post<TeamMembershipDto>('/team/memberships/glacier', input), onSuccess }),
    update: useMutation({
      mutationFn: ({ id, input }: { id: string; input: GlacierUpdateInput }) => api.patch<TeamMembershipDto>(`/team/memberships/${id}`, input),
      onSuccess,
    }),
    cancel: useMutation({
      mutationFn: ({ id, input }: { id: string; input: TeamCancelMembershipInput }) => api.post<TeamMembershipDto>(`/team/memberships/${id}/cancel`, input),
      onSuccess,
    }),
  };
}
