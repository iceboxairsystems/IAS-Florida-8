import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CalendarDto,
  CreateJobInput,
  JobDetailDto,
  JobDto,
  JobEventDto,
  JobStatus,
  JobSummaryDto,
  Page,
  ScheduleJobInput,
  ScheduleResultDto,
  StaffListResponse,
  StaffMemberBasic,
  UpdateJobInput,
} from '@ias/shared';
import { api } from '../lib/api';
import { dashboardKeys } from './dashboard';

export const jobKeys = {
  all: ['jobs'] as const,
  list: (filters: Record<string, unknown>) => ['jobs', 'list', filters] as const,
  detail: (id: string) => ['jobs', 'detail', id] as const,
  timeline: (id: string) => ['jobs', 'timeline', id] as const,
  calendar: (from: string, to: string, technicianId?: string) => ['calendar', from, to, technicianId ?? 'all'] as const,
};

export interface JobListFilters {
  status?: JobStatus[];
  q?: string;
  from?: string;
  to?: string;
  technicianId?: string;
  customerId?: string;
}

export function useJobsInfinite(filters: JobListFilters) {
  return useInfiniteQuery({
    queryKey: jobKeys.list(filters as Record<string, unknown>),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.get<Page<JobSummaryDto>>('/team/jobs', {
        limit: 25,
        cursor: pageParam ?? undefined,
        q: filters.q || undefined,
        status: filters.status?.length ? filters.status.join(',') : undefined,
        from: filters.from,
        to: filters.to,
        technicianId: filters.technicianId,
        customerId: filters.customerId,
      }),
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
  });
}

export function useJob(id: string | undefined) {
  return useQuery({
    queryKey: jobKeys.detail(id ?? ''),
    queryFn: () => api.get<JobDetailDto>(`/team/jobs/${id}`),
    enabled: Boolean(id),
  });
}

export function useJobTimeline(id: string | undefined) {
  return useQuery({
    queryKey: jobKeys.timeline(id ?? ''),
    queryFn: () => api.get<{ items: JobEventDto[] }>(`/team/jobs/${id}/timeline`),
    enabled: Boolean(id),
  });
}

export function useCalendar(from: string, to: string, technicianId?: string) {
  return useQuery({
    queryKey: jobKeys.calendar(from, to, technicianId),
    queryFn: () => api.get<CalendarDto>('/team/calendar', { from, to, technicianId }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}

/** Active staff (technicians for assignment). */
export function useStaff() {
  return useQuery({
    queryKey: ['staff'],
    queryFn: () => api.get<StaffListResponse>('/team/staff'),
    staleTime: 5 * 60_000,
  });
}

export function useTechnicians(): { data: StaffMemberBasic[]; isLoading: boolean } {
  const staff = useStaff();
  return {
    data: (staff.data?.items ?? []).filter((s) => s.role === 'technician' && s.active),
    isLoading: staff.isLoading,
  };
}

function useInvalidateJobs() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: jobKeys.all });
    void qc.invalidateQueries({ queryKey: ['calendar'] });
    void qc.invalidateQueries({ queryKey: dashboardKeys.all });
    void qc.invalidateQueries({ queryKey: ['requests'] });
    void qc.invalidateQueries({ queryKey: ['customers'] });
  };
}

export function useCreateJob() {
  const invalidate = useInvalidateJobs();
  return useMutation({
    mutationFn: (input: CreateJobInput) => api.post<ScheduleResultDto>('/team/jobs', input),
    onSuccess: invalidate,
  });
}

export function useScheduleJob(id: string) {
  const invalidate = useInvalidateJobs();
  return useMutation({
    mutationFn: (input: ScheduleJobInput) => api.post<ScheduleResultDto>(`/team/jobs/${id}/schedule`, input),
    onSuccess: invalidate,
  });
}

export function useUpdateJob(id: string) {
  const invalidate = useInvalidateJobs();
  return useMutation({
    mutationFn: (input: UpdateJobInput) => api.patch<JobDto>(`/team/jobs/${id}`, input),
    onSuccess: invalidate,
  });
}

export function useCancelJob(id: string) {
  const invalidate = useInvalidateJobs();
  return useMutation({
    mutationFn: (reason: string) => api.post<JobDto>(`/team/jobs/${id}/cancel`, { reason }),
    onSuccess: invalidate,
  });
}

/**
 * Canceled → unscheduled again (same number, history and request link).
 * TODO(fixer-api): POST /team/jobs/:id/reopen is being added with its contract in @ias/shared;
 * this hook codes against that path and a JobDto answer (like cancel). Switch to the shared
 * input/output types once they land.
 */
export function useReopenJob(id: string) {
  const invalidate = useInvalidateJobs();
  return useMutation({
    mutationFn: () => api.post<JobDto>(`/team/jobs/${id}/reopen`),
    onSuccess: invalidate,
  });
}
