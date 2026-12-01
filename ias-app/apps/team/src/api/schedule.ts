import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useDebouncedValue } from '@ias/ui';
import type { BusinessSettingsDto, ConflictCheckResultDto, ScheduleConflictDto, ScheduleResultDto } from '@ias/shared';
import { api } from '../lib/api';
import { isConflict } from '../lib/errors';

export function useSettings() {
  return useQuery({
    queryKey: ['settings'],
    queryFn: () => api.get<BusinessSettingsDto>('/team/settings'),
    staleTime: 10 * 60_000,
  });
}

/** Live overlap check while the dispatcher picks a window (no changes are made). */
export function useConflictCheck(input: {
  start: string | null;
  end: string | null;
  technicianIds: string[];
  jobId?: string | undefined;
  emergency?: boolean | undefined;
  estimatedMinutes?: number | undefined;
}) {
  const debounced = useDebouncedValue(input, 300);
  const enabled = Boolean(debounced.start && debounced.end && debounced.technicianIds.length && debounced.end > debounced.start);
  return useQuery({
    queryKey: ['conflicts', debounced],
    queryFn: () =>
      api.get<ConflictCheckResultDto>('/team/schedule/conflicts', {
        start: debounced.start,
        end: debounced.end,
        technicianIds: debounced.technicianIds.join(','),
        jobId: debounced.jobId,
        emergency: debounced.emergency === undefined ? undefined : String(debounced.emergency),
        estimatedMinutes: debounced.estimatedMinutes,
      }),
    enabled,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 15_000,
  });
}

/** Extracts the overlaps from a 409 body. */
export function conflictsOf(error: unknown): ScheduleConflictDto[] {
  if (!isConflict(error)) return [];
  const list = (error.details as { conflicts?: unknown } | undefined)?.conflicts;
  return Array.isArray(list) ? (list as ScheduleConflictDto[]) : [];
}

/**
 * Runs a booking; on a 409 overlap keeps the attempt so the dispatcher can
 * "Schedule anyway" (the same call again with force: true).
 */
export function useForceableBooking() {
  const [pending, setPending] = useState<{ conflicts: ScheduleConflictDto[]; retry: () => Promise<ScheduleResultDto> } | null>(null);
  /**
   * Books once; when `known` overlaps were already found by the live check, asks
   * first (no request) and books with force only after "Schedule anyway".
   */
  const run = async (
    attempt: (force: boolean) => Promise<ScheduleResultDto>,
    known: ScheduleConflictDto[] = [],
  ): Promise<ScheduleResultDto | null> => {
    if (known.length) {
      setPending({ conflicts: known, retry: () => attempt(true) });
      return null;
    }
    try {
      return await attempt(false);
    } catch (error) {
      const conflicts = conflictsOf(error);
      if (conflicts.length) {
        setPending({ conflicts, retry: () => attempt(true) });
        return null;
      }
      throw error;
    }
  };
  return { pending, clear: () => setPending(null), run };
}
