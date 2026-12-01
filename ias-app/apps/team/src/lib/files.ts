/**
 * Files from the API (PDFs, CSV exports, photos).
 * Web: the session cookie goes along with plain links and <img>, so we use the URL as is.
 * iPhone/Android: requests need the Bearer token, so we fetch a blob and use an object URL.
 */
import { useEffect, useState } from 'react';
import { api } from './api';
import { getPlatform, isNative } from './platform';
import { getSessionToken } from './session';

type Query = Record<string, string | number | boolean | null | undefined>;

/** Absolute URL of an API path (path without the /api/v1 prefix). */
export function apiUrl(path: string, query?: Query): string {
  return api.url(path, query);
}

/** Converts an attachment URL from a DTO ("/team/attachments/<id>/file") to a full URL. */
export function attachmentUrl(dtoPath: string, size?: 'thumb' | 'full'): string {
  const [path = '', search = ''] = dtoPath.split('?');
  const params = new URLSearchParams(search);
  if (size) params.set('size', size);
  return api.url(path, Object.fromEntries(params));
}

async function fetchBlob(url: string): Promise<Blob> {
  const headers: Record<string, string> = { 'X-Requested-With': 'ias-app', 'X-Client-Platform': getPlatform() };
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

/** Opens a PDF in a new tab (web) or downloads it (native). */
export async function openApiPdf(path: string, filename: string, query?: Query): Promise<void> {
  const url = api.url(path, query);
  if (!isNative()) {
    const blob = await fetchBlob(url);
    const href = URL.createObjectURL(blob);
    const win = window.open(href, '_blank', 'noopener');
    if (!win) saveBlob(blob, filename);
    window.setTimeout(() => URL.revokeObjectURL(href), 60_000);
    return;
  }
  saveBlob(await fetchBlob(url), filename);
}

/** Image source for an authenticated file: direct URL on web, object URL on native. */
export function useAuthedSrc(url: string | null | undefined): string | null {
  const native = isNative();
  const [src, setSrc] = useState<string | null>(native ? null : (url ?? null));
  useEffect(() => {
    if (!url) {
      setSrc(null);
      return;
    }
    if (!native) {
      setSrc(url);
      return;
    }
    let revoked = false;
    let objectUrl: string | null = null;
    fetchBlob(url)
      .then((blob) => {
        if (revoked) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => setSrc(null));
    return () => {
      revoked = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, native]);
  return src;
}

/** Reads a chosen file as UTF-8 text (CSV imports). */
export function readFileText(file: File): Promise<string> {
  return file.text();
}
