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
    mutations: { retry: false },
  },
});
