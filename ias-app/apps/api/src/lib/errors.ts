import type { ApiErrorCode } from '@ias/shared';

/** An error whose message is safe to show to the user. Anything else becomes a generic 500. */
export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly fields?: Record<string, string[]>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message: string, fields?: Record<string, string[]>) =>
  new AppError(400, fields ? 'validation_failed' : 'bad_request', message, fields);
export const unauthorized = (message = 'Please sign in') => new AppError(401, 'unauthorized', message);
export const mfaRequired = (message = 'Two-step verification required') => new AppError(401, 'mfa_required', message);
export const forbidden = (message = 'You do not have access to this') => new AppError(403, 'forbidden', message);
export const notFound = (what = 'Item') => new AppError(404, 'not_found', `${what} not found`);
export const conflict = (message: string) => new AppError(409, 'conflict', message);
export const paymentFailed = (message: string) => new AppError(402, 'payment_failed', message);
export const serviceUnavailable = (message: string) => new AppError(503, 'service_unavailable', message);
