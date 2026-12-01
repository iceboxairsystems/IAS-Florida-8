/**
 * Files downloaded with the session (CSV exports).
 * Fetched with the Bearer token on iPhone/Android and the cookie on the web,
 * then saved from a blob. Photos and PDFs use short-lived signed links
 * instead (lib/signedUrls.ts), which <img> and the system browser can open.
 */
import { api, getUiLanguage } from './api';
import { getPlatform } from './platform';
import { getSessionToken } from './session';

type Query = Record<string, string | number | boolean | null | undefined>;

async function fetchBlob(url: string): Promise<Blob> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'ias-app',
    'X-Client-Platform': getPlatform(),
    'Accept-Language': getUiLanguage(),
  };
  const token = await getSessionToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers, credentials: 'include' });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  return res.blob();
}

function saveBlob(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/** Downloads a file (CSV export, PDF) from the API. */
export async function downloadApiFile(path: string, filename: string, query?: Query): Promise<void> {
  // Fetched first (also on web) so failures (403, 500) are reported instead of saving an error page.
  saveBlob(await fetchBlob(api.url(path, query)), filename);
}

/** Reads a chosen file as UTF-8 text (CSV imports). */
export function readFileText(file: File): Promise<string> {
  return file.text();
}
