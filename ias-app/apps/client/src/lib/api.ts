/**
 * The single API client for this app. Use it only through TanStack Query
 * hooks in src/api/*. Never call fetch directly.
 */
import { ApiError, createApiClient, type Language } from '@ias/shared';
import { getPlatform } from './platform';
import { getSessionToken } from './session';

/** Fired when the API says the session is gone; the auth provider listens and shows sign-in. */
export const UNAUTHORIZED_EVENT = 'ias:unauthorized';

/**
 * The language the app shows, as @ias/ui's I18nProvider picks it (saved choice in
 * localStorage "ias.language", else English: the default is English everywhere,
 * whatever the device language). Sent as Accept-Language so API error messages
 * come back in it.
 */
export function getUiLanguage(): Language {
  try {
    const stored = window.localStorage.getItem('ias.language');
    if (stored === 'en' || stored === 'es') return stored;
  } catch {
    /* storage unavailable */
  }
  return 'en';
}

export const api = createApiClient({
  baseUrl: (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, ''),
  platform: getPlatform(),
  getToken: getSessionToken,
  getLanguage: getUiLanguage,
  onUnauthorized: (error) => {
    // Private hosted demo: the gate cookie expired. The gate page lives on this same URL, so a reload shows it.
    if (error.code === 'demo_gate_required') {
      window.location.reload();
      return;
    }
    window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT, { detail: error }));
  },
});

export { ApiError };

/** True for errors worth retrying (network, 5xx); never retry 4xx. */
export function isRetryable(error: unknown): boolean {
  return error instanceof ApiError ? error.status === 0 || error.status >= 500 : true;
}
