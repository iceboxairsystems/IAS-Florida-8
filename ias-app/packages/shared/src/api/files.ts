/**
 * Short-lived file links: job photos and estimate / invoice PDFs.
 *
 * An <img> tag, or a PDF opened in the system browser, can't send the native
 * apps' Bearer token (and on the web we don't want to depend on cookies being
 * sent along). So both apps first ask the API for a link that works for a few
 * minutes without a session, with the same access checks as the file itself:
 *
 *   GET /team|portal/attachments/:id/url?size=thumb|full
 *   GET /team|portal/estimates/:id/pdf-url?lang=en|es
 *   GET /team|portal/invoices/:id/pdf-url?lang=en|es
 *
 * The answer is either an S3/R2 presigned URL (photos, production storage) or
 * `/api/v1/files/<token>`: an HMAC-signed token for one file and one signed-in
 * person, served by the public route GET /api/v1/files/:token, which checks
 * the person's access again before streaming the file (PDFs are rendered then).
 */
import { z } from 'zod';

/** How long a file link works (seconds). */
export const FILE_URL_TTL_SECONDS = 300;

export interface FileUrlDto {
  /** Absolute (`https://…`, presigned storage URL) or relative to the API origin (`/api/v1/files/…`). */
  url: string;
  /** When the link stops working (ISO 8601). */
  expiresAt: string;
}

/** GET /api/v1/files/:token — `<base64url payload>.<base64url signature>`. */
export const fileTokenParams = z.object({
  token: z
    .string()
    .min(40)
    .max(1024)
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/),
});

/**
 * Turns `FileUrlDto.url` into something an <img src> or window.open can use:
 * absolute URLs stay as they are; API paths get the API origin in front
 * (`apiBaseUrl` is the app's VITE_API_URL; empty = same origin, the web apps).
 */
export function resolveFileUrl(url: string, apiBaseUrl: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  return `${apiBaseUrl.replace(/\/+$/, '')}${url.startsWith('/') ? url : `/${url}`}`;
}
