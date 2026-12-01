import { useInfiniteQuery, type QueryKey } from '@tanstack/react-query';
import type { Page } from '@ias/shared';
import { api } from '../lib/api';

type Query = Record<string, string | number | boolean | null | undefined>;

/** A `{ items, nextCursor }` list, flattened, with "load more". */
export function usePaged<T>(key: QueryKey, path: string, query: Query = {}, options: { enabled?: boolean; refetchInterval?: number | false } = {}) {
  const result = useInfiniteQuery({
    queryKey: [...key, query],
    queryFn: ({ pageParam }) => api.get<Page<T>>(path, { limit: 25, ...query, cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: options.enabled ?? true,
    refetchInterval: options.refetchInterval ?? false,
  });
  const items = result.data?.pages.flatMap((p) => p.items) ?? [];
  return { ...result, items };
}
