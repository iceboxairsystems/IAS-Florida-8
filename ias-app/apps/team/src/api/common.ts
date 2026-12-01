import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import type { Page } from '@ias/shared';
import { api } from '../lib/api';

type Query = Record<string, string | number | boolean | null | undefined>;

/** Cursor-paged list ({ items, nextCursor }) as an infinite query. */
export function usePaged<T>(key: readonly unknown[], path: string, query: Query = {}, options: { enabled?: boolean; limit?: number } = {}) {
  const result = useInfiniteQuery({
    queryKey: [...key, query],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      void signal;
      return api.get<Page<T>>(path, { limit: options.limit ?? 25, ...query, cursor: pageParam ?? undefined });
    },
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
    enabled: options.enabled ?? true,
  });
  const items = result.data?.pages.flatMap((p) => p.items) ?? [];
  return { ...result, items };
}

/** Invalidates several query families at once after a write. */
export function useInvalidate() {
  const qc = useQueryClient();
  return (...keys: string[]) => {
    for (const key of keys) void qc.invalidateQueries({ queryKey: [key] });
  };
}
