import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MembershipDto, PortalCancelMembershipInput, PortalDeepFreezeSignupInput } from '@ias/shared';
import { api } from '../lib/api';
import { qk } from './keys';

export function useMemberships(enabled = true) {
  return useQuery({
    queryKey: qk.memberships,
    queryFn: async () => (await api.get<{ items: MembershipDto[] }>('/portal/memberships')).items,
    enabled,
  });
}

export function useMembership(id: string | undefined) {
  return useQuery({
    queryKey: qk.membership(id ?? ''),
    queryFn: () => api.get<MembershipDto>(`/portal/memberships/${id}`),
    enabled: Boolean(id),
  });
}

function useMembershipMutation<I>(fn: (input: I) => Promise<MembershipDto>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (membership) => {
      qc.setQueryData(qk.membership(membership.id), membership);
      void qc.invalidateQueries({ queryKey: qk.memberships });
      void qc.invalidateQueries({ queryKey: qk.home });
      void qc.invalidateQueries({ queryKey: qk.paymentMethods });
    },
  });
}

export function useJoinDeepFreeze() {
  return useMembershipMutation((input: PortalDeepFreezeSignupInput) =>
    api.post<MembershipDto>('/portal/memberships/deep-freeze', input),
  );
}

export function useCancelMembership(id: string) {
  return useMembershipMutation((input: PortalCancelMembershipInput) =>
    api.post<MembershipDto>(`/portal/memberships/${id}/cancel`, input),
  );
}

export function useChangeMembershipMethod(id: string) {
  return useMembershipMutation((paymentMethodId: string) =>
    api.put<MembershipDto>(`/portal/memberships/${id}/payment-method`, { paymentMethodId }),
  );
}
