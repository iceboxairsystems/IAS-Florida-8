/**
 * Applies pending migrations from ./drizzle, then the integrity guards
 * (triggers and checks) from src/db/sql/guards.sql.
 * Usage: npm run db:migrate
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { Pool } from 'pg';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { demoPasswordProblem } from '../lib/demo-policy';
import { createDb } from './client';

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

/** Advisory lock held while one process migrates and seeds, so two containers starting together take turns. */
export const MIGRATE_LOCK_KEY = 727_001;

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const preview = process.env.IAS_PREVIEW === 'true';
  // The hosted demo seeds its accounts with SEED_DEMO_PASSWORD: refuse before touching the database when it is
  // missing or weak (lib/demo-policy.ts), so the demo never comes up with the documented development password.
  const demoPassword = process.env.SEED_DEMO_PASSWORD?.trim() || undefined;
  if (preview) {
    const problem = demoPasswordProblem(demoPassword);
    if (problem) throw new Error(`Refusing to prepare the hosted demo: ${problem}`);
  }
  // One session keeps the lock for the whole run (a checked-out client is never closed as idle).
  const lock = createDb(url, { max: 1, statementTimeoutMs: 0 });
  const lockClient = await lock.pool.connect();
  try {
    await lockClient.query('select pg_advisory_lock($1)', [MIGRATE_LOCK_KEY]);
    await runMigrations(url);
    console.log('Migrations applied');
    // Hosted preview (IAS_PREVIEW=true) or an explicit SEED_DEMO=true: load the demo data once.
    // The seed is idempotent: it creates the demo set only when it is absent and never touches real rows.
    if (preview || process.env.SEED_DEMO === 'true') {
      const { seed } = await import('./seed');
      const handle = createDb(url, { max: 2 });
      try {
        const result = await seed(handle.db, { demo: true, ...(demoPassword ? { password: demoPassword } : {}) });
        console.log(`Demo data: ${result.demo}`);
      } finally {
        await handle.close();
      }
    }
  } finally {
    await lockClient.query('select pg_advisory_unlock($1)', [MIGRATE_LOCK_KEY]).catch(() => undefined);
    lockClient.release();
    await lock.close();
  }
}
