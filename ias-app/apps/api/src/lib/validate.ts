import type { z } from 'zod';
import { AppError } from './errors';

/**
 * Validates untrusted input (body, query, params) with a zod schema.
 * Throws a 400 validation_failed with per-field messages.
 */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const fields: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.length ? issue.path.join('.') : '_';
    (fields[key] ??= []).push(issue.message);
  }
  throw new AppError(400, 'validation_failed', 'Some fields are not valid', fields);
}
