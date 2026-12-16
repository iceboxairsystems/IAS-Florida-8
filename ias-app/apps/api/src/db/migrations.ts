/**
 * Schema migrations (./drizzle) and the integrity guards (src/db/sql/guards.sql) as a library.
 * Imported by the migrate command line, provisioning and the local launcher.
 *
 * This file must stay free of command-line behaviour: tsup bundles each entry into one
 * self-contained file, so a module that runs `main()` behind an `import.meta.url === argv[1]`
 * guard would run it again inside every entry that imports it. Commands live in migrate.ts,
 * seed-cli.ts and provision.ts; libraries live here, in seed.ts and in demo.ts.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { Pool } from 'pg';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb } from './client';

// src/db when running from the sources, dist/db inside the bundle (import.meta.url is the file that runs).
const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Finds a file or folder whether this runs from source (src/db) or from the
 * bundle (dist/). MIGRATIONS_DIR / GUARDS_SQL override both.
 */
function locate(override: string | undefined, candidates: string[]): string {
  if (override) return override;
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error(`Not found, looked in: ${candidates.join(', ')}`);
  return found;
}

/** src/db/sql/guards.sql (or dist/db/sql/guards.sql in the image); GUARDS_SQL overrides. */
export const guardsPath = () =>
  locate(process.env.GUARDS_SQL, [
    path.join(here, 'sql', 'guards.sql'),
    path.resolve(here, '..', '..', 'src', 'db', 'sql', 'guards.sql'),
  ]);

/** apps/api/drizzle (committed migrations + meta/_journal.json); MIGRATIONS_DIR overrides. */
export const migrationsFolder = () =>
  locate(process.env.MIGRATIONS_DIR, [path.resolve(here, '..', '..', 'drizzle'), path.resolve(here, '..', 'drizzle')]);

export async function applyGuards(pool: Pool): Promise<void> {
  const sql = await readFile(guardsPath(), 'utf8');
  const client = await pool.connect();
  try {
    await client.query('SET client_min_messages = warning');
    await client.query(sql);
  } finally {
    client.release();
  }
}

export async function runMigrations(url: string): Promise<void> {
  // No statement timeout: a CREATE INDEX or a backfill on a grown table must not be cut off at the
  // API's 30 s limit halfway through a deploy (each migration still runs in its own transaction).
  const handle = createDb(url, { max: 1, statementTimeoutMs: 0 });
  try {
    await migrate(handle.db, { migrationsFolder: migrationsFolder() });
    await applyGuards(handle.pool);
  } finally {
    await handle.close();
  }
}
