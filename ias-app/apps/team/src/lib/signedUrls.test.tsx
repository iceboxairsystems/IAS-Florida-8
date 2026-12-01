import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
let native = false;
vi.mock('./api', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));
vi.mock('./platform', () => ({ isNative: () => native }));

const { openSignedFile, usePdfOpener, useSignedUrl } = await import('./signedUrls');

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

beforeEach(() => {
  native = false;
  get.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe('signed file links', () => {
  it('asks the team API for a photo link of the right size', async () => {
    get.mockResolvedValue({ url: '/api/v1/files/abc.def', expiresAt: inMinutes(5) });
    const { result } = renderHook(() => useSignedUrl({ kind: 'attachment', id: 'p1', size: 'thumb' }), { wrapper });
    await waitFor(() => expect(result.current.url).toBe('/api/v1/files/abc.def'));
    expect(get).toHaveBeenCalledWith('/team/attachments/p1/url', { size: 'thumb' });
  });

  it('opens a PDF link fetched ahead synchronously inside the tap (native: system browser)', async () => {
    native = true;
    get.mockResolvedValue({ url: 'https://api.example.com/api/v1/files/x.y', expiresAt: inMinutes(5) });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { result } = renderHook(() => usePdfOpener({ kind: 'invoice_pdf', id: 'i1', lang: 'es' }), { wrapper });
    await waitFor(() => expect(get).toHaveBeenCalledWith('/team/invoices/i1/pdf-url', { lang: 'es' }));
    await waitFor(async () => {
      open.mockClear();
      // Not awaited: the window must open before the promise settles (no network wait).
      void result.current.open();
      expect(open).toHaveBeenCalledWith('https://api.example.com/api/v1/files/x.y', '_blank');
    });
  });

  it('on the web, opens the tab first and points it at the link when the API answers', async () => {
    get.mockResolvedValue({ url: '/api/v1/files/a.b', expiresAt: inMinutes(5) });
    const replace = vi.fn();
    const tab = { opener: window, location: { replace }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    await act(() => openSignedFile({ kind: 'estimate_pdf', id: 'e1', lang: 'en' }));
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(get).toHaveBeenCalledWith('/team/estimates/e1/pdf-url', { lang: 'en' });
    expect(replace).toHaveBeenCalledWith(`${window.location.origin}/api/v1/files/a.b`);
    expect(tab.opener).toBeNull();
  });

  it('closes the blank tab when the link cannot be had', async () => {
    get.mockRejectedValue(new Error('404'));
    const tab = { opener: window, location: { replace: vi.fn() }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    await expect(openSignedFile({ kind: 'invoice_pdf', id: 'i9' })).rejects.toThrow('404');
    expect(tab.close).toHaveBeenCalled();
  });
});
