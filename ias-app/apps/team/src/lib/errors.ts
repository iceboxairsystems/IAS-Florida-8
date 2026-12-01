/**
 * Turning API errors into what the screens show. The API's messages are
 * written for people (short and friendly), so they are shown as they come.
 */
import type { z } from 'zod';
import { ApiError } from './api';

export type FieldErrors = Record<string, string>;

/** Message to show for any failed request. */
export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message || fallback;
  return fallback;
}

/** First message per field from a validation_failed / bad_request response. */
export function apiFieldErrors(error: unknown): FieldErrors {
  if (!(error instanceof ApiError) || !error.fields) return {};
  const out: FieldErrors = {};
  for (const [key, messages] of Object.entries(error.fields)) {
    const first = messages[0];
    if (first) out[key] = first;
  }
  return out;
}

/** Field errors from a zod result (path joined with dots: "property.zip"). */
export function zodFieldErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path.map(String).join('.') || '_';
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

/** True for HTTP 409 schedule overlaps (body carries `conflicts`). */
export function isConflict(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 409;
}

export function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

export function isForbidden(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403;
}
