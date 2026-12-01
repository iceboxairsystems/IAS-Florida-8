/** Direct reads (and a few test-only writes) on the e2e database. */
import pg from 'pg';
import { DATABASE_URL } from './env';

let pool: pg.Pool | null = null;

function getPool(): pg.Pool {
  pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 3 });
  return pool;
}

export async function query<T extends pg.QueryResultRow = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  const result = await getPool().query<T>(text, values);
  return result.rows;
}

export async function one<T extends pg.QueryResultRow = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T> {
  const rows = await query<T>(text, values);
  if (rows.length !== 1) throw new Error(`Expected one row, got ${rows.length}: ${text}`);
  return rows[0]!;
}

export async function closeDb(): Promise<void> {
  await pool?.end();
  pool = null;
}
