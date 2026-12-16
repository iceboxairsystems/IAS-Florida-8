/**
 * Photo uploads with progress. The shared fetch client can't report upload
 * progress, so this one request uses XMLHttpRequest with the same headers,
 * credentials and error shape as the api client (src/lib/api.ts).
 */
import type { ApiErrorBody, AttachmentDto } from '@ias/shared';
import { ApiError, api, getUiLanguage, UNAUTHORIZED_EVENT } from '../../lib/api';
import { getPlatform } from '../../lib/platform';
import { getSessionToken } from '../../lib/session';

/** Messages for failures without an API answer, in the app's language (as the api client does). */
const FALLBACK = {
  en: {
    generic: 'Something went wrong. Please try again.',
    offline: 'No connection. Check your internet and try again.',
  },
  es: {
    generic: 'Algo salió mal. Inténtalo de nuevo.',
    offline: 'Sin conexión. Revisa tu internet e inténtalo de nuevo.',
  },
} as const;

export interface PhotoUploadFields {
  equipmentId?: string | null;
  findingId?: string | null;
  caption?: string | null;
  visibleToCustomer?: boolean;
}

export async function uploadJobPhotos(
  jobId: string,
  files: File[],
  fields: PhotoUploadFields,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<AttachmentDto[]> {
  const token = await getSessionToken();
  const form = new FormData();
  if (fields.equipmentId) form.append('equipmentId', fields.equipmentId);
  if (fields.findingId) form.append('findingId', fields.findingId);
  if (fields.caption) form.append('caption', fields.caption);
  if (fields.visibleToCustomer !== undefined)
    form.append('visibleToCustomer', String(fields.visibleToCustomer));
  files.forEach((file, index) =>
    form.append(`photo${index}`, file, file.name || `photo-${index + 1}.jpg`),
  );

  const language = getUiLanguage();
  return new Promise<AttachmentDto[]>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', api.url(`/team/jobs/${jobId}/photos`));
    xhr.withCredentials = true;
    xhr.responseType = 'text';
    xhr.setRequestHeader('X-Requested-With', 'ias-app');
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('X-Client-Platform', getPlatform());
    // Like the api client: errors come back in the language the app shows.
    xhr.setRequestHeader('Accept-Language', language);
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0)
        onProgress?.(Math.min(0.99, event.loaded / event.total));
    };
    xhr.onload = () => {
      let data: unknown = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(1);
        resolve(((data as { items?: AttachmentDto[] } | null)?.items ?? []) as AttachmentDto[]);
        return;
      }
      const err = (data as ApiErrorBody | null)?.error;
      const error = new ApiError(
        xhr.status,
        err?.code ?? (xhr.status >= 500 ? 'internal' : 'bad_request'),
        err?.message ?? FALLBACK[language].generic,
        err?.fields,
        err?.requestId,
      );
      // The private demo's access gate (cookie expired): reload to show it; the session is kept.
      if (xhr.status === 401 && error.code === 'demo_gate_required') window.location.reload();
      else if (xhr.status === 401)
        window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT, { detail: error }));
      reject(error);
    };
    xhr.onerror = () => reject(new ApiError(0, 'service_unavailable', FALLBACK[language].offline));
    xhr.ontimeout = xhr.onerror;
    xhr.onabort = () => reject(new DOMException('Upload canceled', 'AbortError'));
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}

const RESIZE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** Phone photos are 3–12 MB; anything bigger than this is shrunk before it leaves the phone. */
const RESIZE_ABOVE_BYTES = 1.5 * 1024 * 1024;
const MAX_EDGE = 2560;

/**
 * Shrinks big photos on the device (longest edge 2560 px, JPEG 85%) so they
 * upload fast over a weak signal. The server re-encodes anyway. Any failure
 * (HEIC the browser can't decode, no canvas) returns the original file.
 */
export async function shrinkPhoto(file: File): Promise<File> {
  if (!RESIZE_TYPES.includes(file.type) || file.size <= RESIZE_ABOVE_BYTES) return file;
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85),
    );
    if (!blob || blob.size >= file.size) return file;
    const name = file.name.replace(/\.(png|webp|jpe?g)$/i, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg', lastModified: file.lastModified });
  } catch {
    return file;
  }
}
