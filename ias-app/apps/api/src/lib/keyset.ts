/**
 * Keyset ("cursor") pagination on a timestamp column, exact to the microsecond.
 *
 * Postgres keeps timestamps in microseconds; a JavaScript Date keeps milliseconds. A cursor built
 * from a Date therefore skipped rows created within the same millisecond as the last row of a page
 * (seen on a fast CI runner: three payments, pages of two, the third never came). The key is the
 * column's microseconds since the epoch, computed and compared in SQL, with the id as tie-breaker.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { badRequest } from './errors';

/** Microseconds since the epoch, as bigint: exact keyset key for a timestamptz column or expression. */
export const epochMicros = (expr: SQL | AnyPgColumn) =>
  sql`(extract(epoch from ${expr}) * 1000000)::bigint`;

/** Opaque cursor: `<microseconds>|<uuid>` in base64url. */
export function encodeMicrosCursor(micros: string, id: string): string {
  return Buffer.from(`${micros}|${id}`).toString('base64url');
}

/** The cursor's parts, or null without a cursor; a malformed cursor is a 400. */
export function decodeMicrosCursor(
  cursor: string | undefined,
): { micros: string; id: string } | null {
  if (!cursor) return null;
  const [micros, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (!micros || !/^-?\d{1,19}$/.test(micros) || !id || !/^[0-9a-f-]{36}$/i.test(id))
    throw badRequest('Invalid cursor');
  return { micros, id };
}

/** Rows strictly after the cursor in `ORDER BY <column> DESC, <id> DESC`. */
export function beforeCursor(
  column: AnyPgColumn,
  idColumn: AnyPgColumn,
  cursor: { micros: string; id: string },
): SQL {
  return sql`(${epochMicros(column)}, ${idColumn}) < (${cursor.micros}::bigint, ${cursor.id}::uuid)`;
}
