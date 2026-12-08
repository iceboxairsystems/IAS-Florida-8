/**
 * Typed fetch client used by both apps.
 *
 * Web (browser): the session is an HttpOnly cookie, so requests use
 * `credentials: 'include'` and send the CSRF header.
 * iPhone/Android (Capacitor): pass `getToken` and the token is sent as a
 * Bearer header (cookies are unreliable inside native web views).
 * Pass `getLanguage` so the API answers errors in the app's language
 * (sent as Accept-Language).
 */
import { API_PREFIX, type ApiErrorBody, type ApiErrorCode } from './api/common';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly fields?: Record<string, string[]>,
    readonly requestId?: string,
    /** The whole JSON response body, for endpoints that add extra data next to `error` (e.g. schedule `conflicts`). */
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiClientOptions {
  /** e.g. https://api.iasflorida.com (no trailing slash). Empty string = same origin. */
  baseUrl: string;
  /** Native apps: returns the stored session token. */
  getToken?: () => string | null | Promise<string | null>;
  /** "web" | "ios" | "android" — sent as X-Client-Platform. */
  platform?: string;
  /** The app's current language ("en" | "es"), sent as Accept-Language so error messages come back in it. */
  getLanguage?: () => string | null | undefined;
  /** Called on 401 so the app can return to the sign-in screen. */
  onUnauthorized?: (error: ApiError) => void;
}

type Query = Record<string, string | number | boolean | null | undefined>;

/** Errors the client makes up itself (no response from the API). */
const CLIENT_MESSAGES = {
  offline: {
    en: 'No connection. Check your internet and try again.',
    es: 'Sin conexión. Revisa tu internet e inténtalo de nuevo.',
  },
  generic: { en: 'Something went wrong. Please try again.', es: 'Algo salió mal. Inténtalo de nuevo.' },
} as const;

export interface ApiClient {
  get<T>(path: string, query?: Query): Promise<T>;
  post<T>(path: string, body?: unknown, init?: { idempotencyKey?: string }): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string): Promise<T>;
  /** Multipart upload (photos, signatures). */
  upload<T>(path: string, form: FormData): Promise<T>;
  /** Absolute URL for a path (e.g. to open a PDF). */
  url(path: string, query?: Query): string;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const buildUrl = (path: string, query?: Query) => {
    const qs = query
      ? Object.entries(query)
          .filter(([, v]) => v !== undefined && v !== null && v !== '')
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
          .join('&')
      : '';
    return `${options.baseUrl}${API_PREFIX}${path}${qs ? `?${qs}` : ''}`;
  };

  const request = async <T>(
    method: string,
    path: string,
    body?: unknown,
    extra: { query?: Query; idempotencyKey?: string; form?: FormData } = {},
  ): Promise<T> => {
    const headers: Record<string, string> = { 'X-Requested-With': 'ias-app', Accept: 'application/json' };
    if (options.platform) headers['X-Client-Platform'] = options.platform;
    const language = options.getLanguage?.() || null;
    if (language) headers['Accept-Language'] = language;
    const clientMessage = (key: keyof typeof CLIENT_MESSAGES) =>
      CLIENT_MESSAGES[key][language?.toLowerCase().startsWith('es') ? 'es' : 'en'];
    const token = options.getToken ? await options.getToken() : null;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (extra.idempotencyKey) headers['Idempotency-Key'] = extra.idempotencyKey;
    let payload: FormData | string | undefined;
    if (extra.form) payload = extra.form;
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }

    let response: Response;
    try {
      response = await fetch(buildUrl(path, extra.query), {
        method,
        headers,
        body: payload ?? null,
        credentials: 'include',
      });
    } catch {
      throw new ApiError(0, 'service_unavailable', clientMessage('offline'));
    }

    if (response.status === 204) return undefined as T;
    const isJson = response.headers.get('content-type')?.includes('application/json');
    const data: unknown = isJson ? await response.json().catch(() => null) : null;
    if (!response.ok) {
      const err = (data as ApiErrorBody | null)?.error;
      const error = new ApiError(
        response.status,
        err?.code ?? (response.status >= 500 ? 'internal' : 'bad_request'),
        err?.message ?? clientMessage('generic'),
        err?.fields,
        err?.requestId,
        (data as Record<string, unknown> | null) ?? undefined,
      );
      if (response.status === 401) options.onUnauthorized?.(error);
      throw error;
    }
    // A 2xx whose body is an error (a proxy or limiter answering "200 { statusCode: 429, error }")
    // is still an error: never hand it to a screen as data.
    const smuggled = data as (Partial<ApiErrorBody> & { statusCode?: unknown }) | null;
    if (
      smuggled !== null &&
      typeof smuggled === 'object' &&
      typeof smuggled.statusCode === 'number' &&
      smuggled.statusCode >= 400 &&
      typeof smuggled.error?.code === 'string'
    ) {
      throw new ApiError(
        smuggled.statusCode,
        smuggled.error.code,
        smuggled.error.message ?? clientMessage('generic'),
        smuggled.error.fields,
        smuggled.error.requestId,
        smuggled as Record<string, unknown>,
      );
    }
    return data as T;
  };

  return {
    get: (path, query) => request('GET', path, undefined, query ? { query } : {}),
    post: (path, body, init) => request('POST', path, body, init?.idempotencyKey ? { idempotencyKey: init.idempotencyKey } : {}),
    put: (path, body) => request('PUT', path, body),
    patch: (path, body) => request('PATCH', path, body),
    delete: (path) => request('DELETE', path),
    upload: (path, form) => request('POST', path, undefined, { form }),
    url: buildUrl,
  };
}
