/**
 * Opaque keyset-pagination cursors: base64url(JSON) validated with zod on the
 * way back in, so a tampered cursor is a 400, never a SQL error.
 *
 * Timestamps are compared as whole milliseconds since the epoch on both sides
 * (`epochMs`), because Postgres keeps microseconds and JavaScript doesn't: a
 * cursor built from a JS Date would otherwise skip rows.
 */
import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { z } from 'zod';
import { badRequest } from '../../lib/errors';

export function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

export function decodeCursor<S extends z.ZodType>(
  schema: S,
  cursor: string | undefined,
): z.output<S> | null {
  if (!cursor) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
    if (parsed.success) return parsed.data;
  } catch {
    // fall through
  }
  throw badRequest('This page link has expired. Please reload the list.');
}

/** Milliseconds since the epoch of a timestamptz expression, as a JS number. */
export function epochMs(expr: SQLWrapper | SQL): SQL<number> {
  return sql<number>`floor(extract(epoch from ${expr}) * 1000)::bigint`.mapWith(Number);
}

/** [epoch ms, uuid] cursor used by date-ordered lists. */
export const timeIdCursorSchema = z.tuple([z.number().int().nonnegative(), z.uuid()]);
