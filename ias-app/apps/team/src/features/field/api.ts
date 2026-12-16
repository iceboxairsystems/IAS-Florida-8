/**
 * TanStack Query hooks for the technician's day and job screen.
 * Status taps (en route, start, pause, resume, complete) update the screen at
 * once and roll back if the server says no.
 */
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import type {
  AttachmentDto,
  CompleteJobResultDto,
  CreateFindingInput,
  EquipmentDto,
  FindingDto,
  InvoiceSummaryDto,
  JobDetailDto,
  JobDto,
  JobEquipmentInput,
  JobEventDto,
  JobSummaryDto,
  MyJobsDto,
  Page,
  UpdateAttachmentInput,
  UpdateFindingInput,
} from '@ias/shared';
import { api } from '../../lib/api';
import { JOB_ACTION_PATH, applyAction, type JobAction } from './jobState';

export const fieldKeys = {
  all: ['field'] as const,
  myJobsAll: ['field', 'my-jobs'] as const,
  myJobs: (date: string) => ['field', 'my-jobs', date] as const,
  job: (id: string) => ['field', 'job', id] as const,
  timeline: (id: string) => ['field', 'job', id, 'timeline'] as const,
  invoices: (id: string) => ['field', 'job', id, 'invoices'] as const,
};

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export function useMyJobs(date: string) {
  return useQuery({
    queryKey: fieldKeys.myJobs(date),
    queryFn: () => api.get<MyJobsDto>('/team/my/jobs', { date }),
    staleTime: 20_000,
    refetchInterval: 120_000,
  });
}

const fetchJob = (id: string) => api.get<JobDetailDto>(`/team/jobs/${id}`);

export function useJob(id: string | undefined) {
  return useQuery({
    queryKey: fieldKeys.job(id ?? ''),
    queryFn: () => fetchJob(id!),
    enabled: Boolean(id),
  });
}

/**
 * Loads the details of the day's jobs in the background so they open
 * instantly (and are still there if the signal drops at the customer's house).
 * Returns what is loaded so far, by job id.
 */
export function useJobDetails(
  jobs: readonly JobSummaryDto[] | undefined,
): Map<string, JobDetailDto> {
  const results = useQueries({
    queries: (jobs ?? [])
      .filter((j) => j.status !== 'canceled')
      .map((j) => ({
        queryKey: fieldKeys.job(j.id),
        queryFn: () => fetchJob(j.id),
        staleTime: 60_000,
      })),
  });
  const map = new Map<string, JobDetailDto>();
  results.forEach((r) => {
    if (r.data) map.set(r.data.id, r.data);
  });
  return map;
}

export function useJobTimeline(id: string, enabled = true) {
  return useQuery({
    queryKey: fieldKeys.timeline(id),
    queryFn: () => api.get<{ items: JobEventDto[] }>(`/team/jobs/${id}/timeline`),
    enabled,
  });
}

export function useJobInvoices(id: string, enabled = true) {
  return useQuery({
    queryKey: fieldKeys.invoices(id),
    queryFn: () => api.get<Page<InvoiceSummaryDto>>('/team/invoices', { jobId: id, limit: 10 }),
    enabled,
  });
}

// ---------------------------------------------------------------------------
// Cache helpers
// ---------------------------------------------------------------------------

function patchJobDetail(qc: QueryClient, id: string, patch: (job: JobDetailDto) => JobDetailDto) {
  qc.setQueryData<JobDetailDto>(fieldKeys.job(id), (old) => (old ? patch(old) : old));
}

function patchJobSummaries(qc: QueryClient, id: string, patch: Partial<JobSummaryDto>) {
  qc.setQueriesData<MyJobsDto>({ queryKey: fieldKeys.myJobsAll }, (old) =>
    old ? { ...old, jobs: old.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) } : old,
  );
}

/** Merges the job returned by a workflow action into the detail and list caches. */
function mergeJob(qc: QueryClient, job: JobDto) {
  patchJobDetail(qc, job.id, (old) => ({ ...old, ...job }));
  patchJobSummaries(qc, job.id, {
    status: job.status,
    paused: Boolean(job.pausedAt),
    completedAt: job.completedAt,
    technicians: job.technicians,
  });
}

// ---------------------------------------------------------------------------
// Workflow actions
// ---------------------------------------------------------------------------

export interface JobActionVariables {
  action: JobAction;
  /** complete: { workSummary }; pause: { reason } */
  body?: Record<string, unknown>;
}

type Snapshot = {
  detail: JobDetailDto | undefined;
  lists: [readonly unknown[], MyJobsDto | undefined][];
};

/** En route / start / pause / resume / complete with optimistic UI and rollback. */
export function useJobAction(jobId: string) {
  const qc = useQueryClient();
  return useMutation<JobDto | CompleteJobResultDto, Error, JobActionVariables, Snapshot>({
    mutationKey: ['field', 'job-action', jobId],
    mutationFn: ({ action, body }) =>
      api.post<JobDto | CompleteJobResultDto>(
        `/team/jobs/${jobId}/${JOB_ACTION_PATH[action]}`,
        body ?? {},
      ),
    onMutate: async ({ action }) => {
      await qc.cancelQueries({ queryKey: fieldKeys.job(jobId), exact: true });
      await qc.cancelQueries({ queryKey: fieldKeys.myJobsAll });
      const snapshot: Snapshot = {
        detail: qc.getQueryData<JobDetailDto>(fieldKeys.job(jobId)),
        lists: qc.getQueriesData<MyJobsDto>({ queryKey: fieldKeys.myJobsAll }),
      };
      const current =
        snapshot.detail ??
        snapshot.lists.flatMap(([, d]) => d?.jobs ?? []).find((j) => j.id === jobId);
      if (current) {
        try {
          const next = applyAction(current, action);
          patchJobDetail(qc, jobId, (old) => ({
            ...old,
            status: next.status,
            pausedAt: next.pausedAt !== undefined ? next.pausedAt : old.pausedAt,
            enRouteAt: next.enRouteAt ?? old.enRouteAt,
            startedAt: next.startedAt ?? old.startedAt,
            completedAt: next.completedAt ?? old.completedAt,
          }));
          patchJobSummaries(qc, jobId, {
            status: next.status,
            ...(next.paused !== undefined ? { paused: next.paused } : {}),
          });
        } catch {
          /* not allowed from the cached state: let the server decide */
        }
      }
      return snapshot;
    },
    onError: (_error, _vars, snapshot) => {
      if (!snapshot) return;
      qc.setQueryData(fieldKeys.job(jobId), snapshot.detail);
      snapshot.lists.forEach(([key, data]) => qc.setQueryData(key, data));
    },
    onSuccess: (result) => {
      const job = 'job' in result ? result.job : result;
      mergeJob(qc, job);
    },
    onSettled: () => {
      // The job itself too: after a 409 ("already in progress" from another phone) the rolled-back
      // snapshot is stale, and the buttons must follow the server's state.
      void qc.invalidateQueries({ queryKey: fieldKeys.job(jobId), exact: true });
      void qc.invalidateQueries({ queryKey: fieldKeys.myJobsAll });
      void qc.invalidateQueries({ queryKey: fieldKeys.timeline(jobId) });
      void qc.invalidateQueries({ queryKey: fieldKeys.invoices(jobId) });
    },
  });
}

// ---------------------------------------------------------------------------
// Equipment, findings, photos
// ---------------------------------------------------------------------------

export function useSaveEquipment(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: JobEquipmentInput) =>
      api.post<EquipmentDto>(`/team/jobs/${jobId}/equipment`, input),
    onSuccess: (saved) => {
      patchJobDetail(qc, jobId, (old) => {
        const exists = old.equipment.some((e) => e.id === saved.id);
        return {
          ...old,
          equipment: exists
            ? old.equipment.map((e) => (e.id === saved.id ? saved : e))
            : [...old.equipment, saved],
        };
      });
    },
  });
}

export type SaveFindingVariables =
  | { findingId?: undefined; input: CreateFindingInput }
  | { findingId: string; input: UpdateFindingInput };

export function useSaveFinding(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: SaveFindingVariables) =>
      vars.findingId
        ? api.patch<FindingDto>(`/team/jobs/${jobId}/findings/${vars.findingId}`, vars.input)
        : api.post<FindingDto>(`/team/jobs/${jobId}/findings`, vars.input),
    onSuccess: (saved) => {
      patchJobDetail(qc, jobId, (old) => {
        const exists = old.findings.some((f) => f.id === saved.id);
        return {
          ...old,
          findings: exists
            ? old.findings.map((f) => (f.id === saved.id ? saved : f))
            : [...old.findings, saved],
        };
      });
    },
  });
}

export function useDeleteFinding(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (findingId: string) =>
      api.delete<void>(`/team/jobs/${jobId}/findings/${findingId}`),
    onSuccess: (_r, findingId) =>
      patchJobDetail(qc, jobId, (old) => ({
        ...old,
        findings: old.findings.filter((f) => f.id !== findingId),
      })),
  });
}

/** Puts freshly uploaded photos into the job without waiting for a refetch. */
export function useAddPhotosToCache(jobId: string) {
  const qc = useQueryClient();
  return (items: AttachmentDto[]) =>
    patchJobDetail(qc, jobId, (old) => ({
      ...old,
      photos: [...old.photos.filter((p) => !items.some((i) => i.id === p.id)), ...items],
    }));
}

export function useUpdatePhoto(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateAttachmentInput }) =>
      api.patch<AttachmentDto>(`/team/attachments/${id}`, input),
    onSuccess: (saved) =>
      patchJobDetail(qc, jobId, (old) => ({
        ...old,
        photos: old.photos.map((p) => (p.id === saved.id ? saved : p)),
      })),
  });
}

export function useDeletePhoto(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/team/attachments/${id}`),
    onSuccess: (_r, id) =>
      patchJobDetail(qc, jobId, (old) => ({
        ...old,
        photos: old.photos.filter((p) => p.id !== id),
      })),
  });
}
