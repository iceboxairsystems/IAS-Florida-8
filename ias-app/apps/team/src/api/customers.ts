import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ContactCreateInput,
  ContactDto,
  ContactUpdateInput,
  CustomerCreateInput,
  CustomerCreateResultDto,
  CustomerDetailDto,
  CustomerHistoryEntryDto,
  CustomerImportResultDto,
  CustomerListItemDto,
  CustomerType,
  CustomerUpdateInput,
  DuplicateMatchDto,
  EquipmentCreateInput,
  EquipmentDto,
  EquipmentHistoryDto,
  EquipmentQrDto,
  EquipmentUpdateInput,
  NotificationDto,
  Page,
  PortalUserAdminDto,
  PortalUserUpdateInput,
  PropertyCreateInput,
  PropertyDto,
  PropertyQrSheetDto,
  PropertyUpdateInput,
  RegistrationApproveInput,
  RegistrationApproveResultDto,
  RegistrationDto,
  SavedPaymentMethodDto,
  ServiceRequestDto,
  ServiceRequestStatus,
} from '@ias/shared';
import { api } from '../lib/api';
import { dashboardKeys } from './dashboard';
import { usePaged } from './common';

export const customerKeys = {
  all: ['customers'] as const,
  detail: (id: string) => ['customers', 'detail', id] as const,
};

/** Async search for comboboxes. */
export async function searchCustomers(q: string): Promise<CustomerListItemDto[]> {
  return (await api.get<Page<CustomerListItemDto>>('/team/customers', { q, limit: 10 })).items;
}

export function useCustomerList(filters: { q?: string; type?: CustomerType; status?: 'active' | 'archived' | 'all'; hasMembership?: boolean }) {
  return usePaged<CustomerListItemDto>(['customers', 'list'], '/team/customers', {
    q: filters.q || undefined,
    type: filters.type,
    status: filters.status,
    hasMembership: filters.hasMembership === undefined ? undefined : String(filters.hasMembership),
  });
}

export function useCustomer(id: string | null | undefined) {
  return useQuery({
    queryKey: customerKeys.detail(id ?? ''),
    queryFn: () => api.get<CustomerDetailDto>(`/team/customers/${id}`),
    enabled: Boolean(id),
  });
}

export function useCustomerHistory(id: string) {
  return usePaged<CustomerHistoryEntryDto>(['customers', 'history', id], `/team/customers/${id}/history`, {}, { limit: 30 });
}

export function useCustomerMessages(id: string, enabled = true) {
  return usePaged<NotificationDto>(['customers', 'messages', id], '/team/notifications', { customerId: id }, { enabled, limit: 20 });
}

export function usePaymentMethods(customerId: string) {
  return useQuery({
    queryKey: ['customers', 'payment-methods', customerId],
    queryFn: () => api.get<{ items: SavedPaymentMethodDto[] }>(`/team/customers/${customerId}/payment-methods`),
  });
}

export function useEquipmentHistory(id: string | null) {
  return useQuery({
    queryKey: ['equipment', 'history', id],
    queryFn: () => api.get<EquipmentHistoryDto>(`/team/equipment/${id}/history`),
    enabled: Boolean(id),
  });
}

export async function findDuplicates(query: { phone?: string; email?: string; excludeId?: string }): Promise<DuplicateMatchDto[]> {
  return (await api.get<{ items: DuplicateMatchDto[] }>('/team/customers/duplicates', query)).items;
}

function useCustomerInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: customerKeys.all });
    void qc.invalidateQueries({ queryKey: ['equipment'] });
    void qc.invalidateQueries({ queryKey: ['jobs'] });
  };
}

export function useCreateCustomer() {
  const invalidate = useCustomerInvalidate();
  return useMutation({
    mutationFn: (input: CustomerCreateInput) => api.post<CustomerCreateResultDto>('/team/customers', input),
    onSuccess: invalidate,
  });
}

export function useCustomerMutations(customerId: string) {
  const invalidate = useCustomerInvalidate();
  const opts = { onSuccess: invalidate };
  return {
    update: useMutation({ mutationFn: (input: CustomerUpdateInput) => api.patch<CustomerDetailDto>(`/team/customers/${customerId}`, input), ...opts }),
    archive: useMutation({ mutationFn: () => api.post<CustomerDetailDto>(`/team/customers/${customerId}/archive`), ...opts }),
    restore: useMutation({ mutationFn: () => api.post<CustomerDetailDto>(`/team/customers/${customerId}/restore`), ...opts }),
    addContact: useMutation({ mutationFn: (input: ContactCreateInput) => api.post<ContactDto>(`/team/customers/${customerId}/contacts`, input), ...opts }),
    updateContact: useMutation({
      mutationFn: ({ id, input }: { id: string; input: ContactUpdateInput }) => api.patch<ContactDto>(`/team/customers/${customerId}/contacts/${id}`, input),
      ...opts,
    }),
    removeContact: useMutation({ mutationFn: (id: string) => api.delete<void>(`/team/customers/${customerId}/contacts/${id}`), ...opts }),
    addProperty: useMutation({ mutationFn: (input: PropertyCreateInput) => api.post<PropertyDto>(`/team/customers/${customerId}/properties`, input), ...opts }),
    updateProperty: useMutation({
      mutationFn: ({ id, input }: { id: string; input: PropertyUpdateInput }) => api.patch<PropertyDto>(`/team/properties/${id}`, input),
      ...opts,
    }),
    addEquipment: useMutation({
      mutationFn: ({ propertyId, input }: { propertyId: string; input: EquipmentCreateInput }) =>
        api.post<EquipmentDto>(`/team/properties/${propertyId}/equipment`, input),
      ...opts,
    }),
    updateEquipment: useMutation({
      mutationFn: ({ id, input }: { id: string; input: EquipmentUpdateInput }) => api.patch<EquipmentDto>(`/team/equipment/${id}`, input),
      ...opts,
    }),
    removeEquipment: useMutation({
      mutationFn: (id: string) => api.delete<{ result: 'deleted' | 'retired' }>(`/team/equipment/${id}`),
      ...opts,
    }),
    /** Archives the address, or deletes it when it has no history. */
    removeProperty: useMutation({
      mutationFn: (id: string) => api.delete<{ result: 'deleted' | 'archived' }>(`/team/properties/${id}`),
      ...opts,
    }),
    restoreProperty: useMutation({ mutationFn: (id: string) => api.post<PropertyDto>(`/team/properties/${id}/restore`), ...opts }),
    updatePortalUser: useMutation({
      mutationFn: ({ id, input }: { id: string; input: PortalUserUpdateInput }) => api.patch<PortalUserAdminDto>(`/team/portal-users/${id}`, input),
      ...opts,
    }),
    turnOffAutopay: useMutation({
      mutationFn: (paymentMethodId: string) =>
        api.post<{ items: SavedPaymentMethodDto[] }>(`/team/customers/${customerId}/autopay`, { paymentMethodId, enabled: false }),
      ...opts,
    }),
  };
}

export function useImportCustomers() {
  const invalidate = useCustomerInvalidate();
  return useMutation({
    mutationFn: (input: { csv: string; dryRun: boolean }) => api.post<CustomerImportResultDto>('/team/customers/import', input),
    onSuccess: (result) => {
      if (!result.dryRun) invalidate();
    },
  });
}

/* ── Service requests ── */

export function useRequests(status: ServiceRequestStatus | undefined) {
  return usePaged<ServiceRequestDto>(['requests', 'list'], '/team/requests', { status });
}

export function useRequest(id: string | null | undefined) {
  return useQuery({
    queryKey: ['requests', 'detail', id],
    queryFn: () => api.get<ServiceRequestDto>(`/team/requests/${id}`),
    enabled: Boolean(id),
  });
}

export function useDeclineRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => api.post<ServiceRequestDto>(`/team/requests/${id}/decline`, { reason }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['requests'] });
      void qc.invalidateQueries({ queryKey: dashboardKeys.all });
    },
  });
}

/* ── Registrations ── */

export function useRegistrations() {
  return usePaged<RegistrationDto>(['registrations'], '/team/registrations', {});
}

export function useRegistrationActions() {
  const qc = useQueryClient();
  const onSuccess = () => {
    void qc.invalidateQueries({ queryKey: ['registrations'] });
    void qc.invalidateQueries({ queryKey: dashboardKeys.all });
    void qc.invalidateQueries({ queryKey: customerKeys.all });
  };
  return {
    approve: useMutation({
      mutationFn: ({ id, input }: { id: string; input: RegistrationApproveInput }) =>
        api.post<RegistrationApproveResultDto>(`/team/registrations/${id}/approve`, input),
      onSuccess,
    }),
    reject: useMutation({
      mutationFn: ({ id, reason }: { id: string; reason: string }) => api.post<PortalUserAdminDto>(`/team/registrations/${id}/reject`, { reason }),
      onSuccess,
    }),
  };
}

/**
 * Sticker codes to print: one unit, or every active unit of an address. The
 * POST creates missing codes (idempotent), so it is safe as a query.
 */
export function useStickerCodes(target: { equipmentId: string | null; propertyId: string | null }) {
  const { equipmentId, propertyId } = target;
  return useQuery({
    queryKey: ['qr-stickers', equipmentId ?? '', propertyId ?? ''],
    enabled: Boolean(equipmentId || propertyId),
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<EquipmentQrDto[]> => {
      if (equipmentId) return [await api.post<EquipmentQrDto>(`/team/equipment/${equipmentId}/qr`, {})];
      return (await api.post<PropertyQrSheetDto>(`/team/properties/${propertyId}/equipment-qr`, {})).items;
    },
  });
}
