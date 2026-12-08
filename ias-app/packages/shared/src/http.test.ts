import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from './http';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

afterEach(() => vi.unstubAllGlobals());

describe('createApiClient', () => {
  it('returns 2xx JSON as data and sends the app headers', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { items: [1, 2] }));
    vi.stubGlobal('fetch', fetchMock);
    const api = createApiClient({ baseUrl: '', getLanguage: () => 'es' });
    await expect(api.get<{ items: number[] }>('/team/jobs')).resolves.toEqual({ items: [1, 2] });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/team/jobs');
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Requested-With']).toBe('ias-app');
    expect(headers['Accept-Language']).toBe('es');
  });

  it('turns a 4xx into an ApiError with the body code and message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(404, { error: { code: 'not_found', message: 'No such job' } })));
    const api = createApiClient({ baseUrl: '' });
    const error = await api.get('/team/jobs/x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, code: 'not_found', message: 'No such job' });
  });

  it('rejects a 2xx whose body is an error instead of handing it to a screen', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(200, { statusCode: 429, error: { code: 'rate_limited', message: 'Too many requests.' } }),
      ),
    );
    const api = createApiClient({ baseUrl: '' });
    const error = await api.get('/team/jobs').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 429, code: 'rate_limited', message: 'Too many requests.' });
  });

  it('does not mistake data that happens to have an error field for an error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, { error: null, statusCode: 'ok', items: [] })));
    const api = createApiClient({ baseUrl: '' });
    await expect(api.get('/team/jobs')).resolves.toEqual({ error: null, statusCode: 'ok', items: [] });
  });
});
