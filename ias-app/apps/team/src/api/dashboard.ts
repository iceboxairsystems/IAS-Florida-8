import { useQuery } from '@tanstack/react-query';
import type { DashboardDto, OfficeDashboardDto } from '@ias/shared';
import { api } from '../lib/api';

export const dashboardKeys = { all: ['dashboard'] as const };

export function useDashboard(enabled = true) {
  return useQuery({
    queryKey: dashboardKeys.all,
    queryFn: () => api.get<DashboardDto>('/team/dashboard'),
    enabled,
    refetchInterval: 60_000,
  });
}

/** Office dashboard or null (technician view / still loading). */
export function officeDashboard(data: DashboardDto | undefined): OfficeDashboardDto | null {
  return data?.kind === 'office' ? data : null;
}
