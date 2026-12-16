/**
 * Building blocks for the HTTP API contract. Request bodies are validated with
 * these zod schemas on the server; the apps import the inferred types.
 */
import { z } from 'zod';
import { LANGUAGES } from '../enums';
import { normalizeEmail, normalizeUsPhone } from '../format';

export const API_PREFIX = '/api/v1';

export const idSchema = z.uuid();
export const idParams = z.object({ id: idSchema });

/** Integer cents, $0 to $1,000,000. */
export const centsSchema = z.number().int().min(0).max(100_000_000);

/** Accepts common US formats and outputs E.164 (+13055551234). */
export const usPhoneSchema = z
  .string()
  .trim()
  .max(32)
  .transform((value, ctx) => {
    const phone = normalizeUsPhone(value);
    if (!phone) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid US phone number' });
      return z.NEVER;
    }
    return phone;
  });

export const emailSchema = z.string().trim().max(254).pipe(z.email()).transform(normalizeEmail);

export const languageSchema = z.enum(LANGUAGES);

/** ISO 8601 date-time with offset, e.g. 2026-12-01T13:00:00.000Z */
export const dateTimeSchema = z.iso.datetime({ offset: true });

/** Calendar date, e.g. 2026-12-01 */
export const dateSchema = z.iso.date();

export const pageQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(100).optional(),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export const API_ERROR_CODES = [
  'bad_request',
  'validation_failed',
  'unauthorized',
  'mfa_required',
  'forbidden',
  'not_found',
  'conflict',
  'rate_limited',
  'payment_failed',
  'service_unavailable',
  'internal',
  /** 409: an estimate has a "quote on site" line still at $0 (price it before sending or signing). */
  'unpriced_lines',
  /** 409: the invoice has no lines, so there is nothing to issue (void the draft instead). */
  'nothing_to_bill',
  /** 401: private hosted demo without its gate cookie; the apps reload so the gate page shows (plugins/demo-gate.ts). */
  'demo_gate_required',
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** Every error response has this shape. `message` is safe to show to the user. */
export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
    /** Field errors for validation_failed: { "email": ["Invalid email"] } */
    fields?: Record<string, string[]>;
    requestId?: string;
  };
}
