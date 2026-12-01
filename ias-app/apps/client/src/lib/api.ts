/**
 * The single API client for this app. Use it only through TanStack Query
 * hooks in src/api/*. Never call fetch directly.
 */
import { ApiError, createApiClient } from '@ias/shared';
import { getPlatform } from './platform';
import { getSessionToken } from './session';

/** Fired when the API says the session is gone; the auth provider listens and shows sign-in. */
export const UNAUTHORIZED_EVENT = 'ias:unauthorized';

export const api = createApiClient({
  baseUrl: (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, ''),
  platform: getPlatform(),
  getToken: getSessionToken,
  onUnauthorized: (error) => window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT, { detail: error })),
});

export { ApiError };

/** True for errors worth retrying (network, 5xx); never retry 4xx. */
export function isRetryable(error: unknown): boolean {
  return error instanceof ApiError ? error.status === 0 || error.status >= 500 : true;
}
