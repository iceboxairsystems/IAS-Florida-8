import { QueryClient } from '@tanstack/react-query';
import { isRetryable } from './api';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: true,
      retry: (count, error) => count < 2 && isRetryable(error),
    },
    // offlineFirst: a submit while the device is offline still tries once and fails with ApiError(0),
    // so the form shows "No connection" right away. TanStack's default ('online') pauses the mutation
    // silently until the connection is back, which looked like a hang in the demo rehearsal.
    mutations: { retry: false, networkMode: 'offlineFirst' },
  },
});
