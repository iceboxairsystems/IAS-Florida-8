/**
 * Photos and PDFs through short-lived signed links (contract:
 * packages/shared/src/api/files.ts). Used on every platform:
 * - <img src> and links opened in the system browser can't send the native
 *   app's Bearer token, and a link works the same in a browser and in the app;
 * - the API checks access when the link is made AND when it's opened.
 * Links live five minutes; they are cached a little less and fetched again
 * when a screen needs one later.
 */
import { useQueries, useQuery } from '@tanstack/react-query';
import { FILE_URL_TTL_SECONDS, resolveFileUrl, type FileUrlDto, type Language } from '@ias/shared';
import { api } from './api';
import { isNative } from './platform';

const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

/** Reuse a link for four minutes (it works for five). */
const FRESH_MS = (FILE_URL_TTL_SECONDS - 60) * 1000;

export type SignedFile =
  | { kind: 'attachment'; id: string; size: 'thumb' | 'full' }
  | { kind: 'estimate_pdf'; id: string; lang?: Language | undefined }
  | { kind: 'invoice_pdf'; id: string; lang?: Language | undefined };

export interface SignedUrl {
  /** Ready for <img src> / window.open (absolute in the native apps). */
  url: string;
  /** Epoch ms when the link stops working. */
  expiresAt: number;
}

function endpoint(file: SignedFile): { path: string; query: Record<string, string | undefined> } {
  switch (file.kind) {
    case 'attachment':
      return { path: `/portal/attachments/${file.id}/url`, query: { size: file.size } };
    case 'estimate_pdf':
      return { path: `/portal/estimates/${file.id}/pdf-url`, query: { lang: file.lang } };
    case 'invoice_pdf':
      return { path: `/portal/invoices/${file.id}/pdf-url`, query: { lang: file.lang } };
  }
}

export const signedUrlKey = (file: SignedFile) =>
  ['signed-url', file.kind, file.id, file.kind === 'attachment' ? file.size : (file.lang ?? '')] as const;

/** Asks the API for a fresh link. */
export async function fetchSignedUrl(file: SignedFile): Promise<SignedUrl> {
  const { path, query } = endpoint(file);
  const dto = await api.get<FileUrlDto>(path, query);
  return { url: resolveFileUrl(dto.url, API_BASE), expiresAt: Date.parse(dto.expiresAt) };
}

const queryOptions = (file: SignedFile, keepFresh: boolean) => ({
  queryKey: signedUrlKey(file),
  queryFn: () => fetchSignedUrl(file),
  staleTime: FRESH_MS,
  gcTime: FRESH_MS,
  // Images: a shown image keeps working after its link expires, so don't swap the src for nothing.
  // PDF links: keep a working link at hand for the tap (see usePdfOpener).
  refetchOnWindowFocus: keepFresh,
  refetchOnReconnect: keepFresh,
  refetchInterval: keepFresh ? FRESH_MS : (false as const),
  retry: 1,
});

/** Signed link of one photo (null while loading or when it can't be had). */
export function useSignedUrl(file: SignedFile | null): {
  url: string | null;
  failed: boolean;
  /** Ask for a new link (e.g. an <img> failed because the link expired). */
  renew: () => void;
} {
  const query = useQuery({
    ...queryOptions(file ?? { kind: 'attachment', id: '', size: 'thumb' }, false),
    enabled: Boolean(file?.id),
  });
  return { url: query.data?.url ?? null, failed: query.isError, renew: () => void query.refetch() };
}

/** Signed links of several photos at once, by file id (missing while loading). */
export function useSignedUrls(files: SignedFile[]): Map<string, string> {
  const results = useQueries({ queries: files.map((file) => queryOptions(file, false)) });
  const out = new Map<string, string>();
  results.forEach((result, i) => {
    const file = files[i];
    if (file && result.data) out.set(file.id, result.data.url);
  });
  return out;
}

/** Opens a link in the system browser (app) or a new tab (web). Call it inside the tap. */
function openNow(url: string): void {
  if (isNative()) {
    // Capacitor hands `_blank` windows to Safari / the default Android browser.
    window.open(url, '_blank');
    return;
  }
  const tab = window.open(url, '_blank');
  if (tab) tab.opener = null;
  else window.location.assign(url);
}

/**
 * Opens a PDF when no link was fetched ahead. Web: a new tab opened right away
 * (inside the click, so popup blockers allow it), pointed at the link once the
 * API answers. App: the system browser once the link arrives.
 */
export async function openSignedFile(file: SignedFile): Promise<void> {
  if (isNative()) {
    window.open((await fetchSignedUrl(file)).url, '_blank');
    return;
  }
  const tab = window.open('', '_blank');
  try {
    const url = new URL((await fetchSignedUrl(file)).url, window.location.href).href;
    if (tab) {
      tab.opener = null;
      tab.location.replace(url);
    } else {
      window.location.assign(url);
    }
  } catch (error) {
    tab?.close();
    throw error;
  }
}

/**
 * A PDF button: fetches the link ahead and keeps it fresh, so the tap opens it
 * immediately (iPhone only lets an app open the browser straight from a tap,
 * not after waiting for the network). Falls back to fetching on tap.
 */
export function usePdfOpener(file: SignedFile, enabled = true): { open: () => Promise<void> } {
  const query = useQuery({ ...queryOptions(file, true), enabled });
  return {
    open: async () => {
      const ready = query.data;
      if (ready && ready.expiresAt - Date.now() > 15_000) {
        openNow(ready.url);
        return;
      }
      await openSignedFile(file);
    },
  };
}
