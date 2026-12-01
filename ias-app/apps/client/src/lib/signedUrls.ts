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

/** Asks the API for a fresh link and returns it ready for <img src> / window.open. */
export async function fetchSignedUrl(file: SignedFile): Promise<string> {
  const { path, query } = endpoint(file);
  const dto = await api.get<FileUrlDto>(path, query);
  return resolveFileUrl(dto.url, API_BASE);
}

const queryOptions = (file: SignedFile) => ({
  queryKey: signedUrlKey(file),
  queryFn: () => fetchSignedUrl(file),
  staleTime: FRESH_MS,
  gcTime: FRESH_MS,
  // A shown image keeps working after its link expires: don't swap the src for nothing.
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  retry: 1,
});

/** Signed link of one file (null while loading or when it can't be had). */
export function useSignedUrl(file: SignedFile | null): {
  url: string | null;
  failed: boolean;
  /** Ask for a new link (e.g. an <img> failed because the link expired). */
  renew: () => void;
} {
  const query = useQuery({
    ...queryOptions(file ?? { kind: 'attachment', id: '', size: 'thumb' }),
    enabled: Boolean(file?.id),
  });
  return {
    url: query.data ?? null,
    failed: query.isError,
    renew: () => void query.refetch(),
  };
}

/** Signed links of several files at once, by file id (missing while loading). */
export function useSignedUrls(files: SignedFile[]): Map<string, string> {
  const results = useQueries({ queries: files.map((file) => queryOptions(file)) });
  const out = new Map<string, string>();
  results.forEach((result, i) => {
    const file = files[i];
    if (file && result.data) out.set(file.id, result.data);
  });
  return out;
}

/**
 * Opens a PDF. iPhone/Android: in the system browser (Capacitor hands
 * `_blank` windows to Safari / the default browser). Web: a new tab, opened
 * right away inside the click so popup blockers allow it, then pointed at
 * the link once the API answers.
 */
export async function openSignedFile(file: SignedFile): Promise<void> {
  if (isNative()) {
    window.open(await fetchSignedUrl(file), '_blank');
    return;
  }
  const tab = window.open('', '_blank');
  try {
    const url = new URL(await fetchSignedUrl(file), window.location.href).href;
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
