/**
 * Applies pending migrations from ./drizzle, then the integrity guards
 * (triggers and checks) from src/db/sql/guards.sql.
 * Usage: npm run db:migrate
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb } from './client';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function applyGuards(pool: import('pg').Pool): Promise<void> {
  const sql = await readFile(path.join(here, 'sql', 'guards.sql'), 'utf8');
  const client = await pool.connect();
  try {
    await client.query('SET client_min_messages = warning');
    await client.query(sql);
  } finally {
    client.release();
  }
}

export async function runMigrations(url: string): Promise<void> {
  const handle = createDb(url, { max: 1 });
  try {
    await migrate(handle.db, { migrationsFolder: path.join(here, '..', '..', 'drizzle') });
    await applyGuards(handle.pool);
  } finally {
    await handle.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  await runMigrations(url);
  console.log('Migrations applied');
}
