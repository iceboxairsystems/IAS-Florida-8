/**
 * Where demo data may go. Shared by the command lines (migrate.ts, seed-cli.ts) so the rule is
 * the same everywhere: the demo set only ever lands in a throw-away database. Never a Supabase
 * project, never a database that already holds real staff accounts or another application's
 * tables, and never with NODE_ENV=production unless this is the hosted preview (IAS_PREVIEW=true).
 */
import type { Pool } from 'pg';
import { demoPasswordProblem } from '../lib/demo-policy';
import { DEMO_FILES_TABLE_SQL } from '../lib/storage';
import { createDb } from './client';
import { DEMO_STAFF_EMAIL_DOMAIN, seed, type SeedResult } from './seed';

/** Advisory lock held while one process migrates and seeds, so the demo's two services starting together take turns. */
export const DEMO_MIGRATE_LOCK_KEY = 727_001;

/** Refuses Supabase hosts (direct and pooler) and unparsable URLs. */
export function assertDemoDatabaseAllowed(url: string): void {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    throw new Error('DATABASE_URL is not a valid URL');
  }
  if (/\.supabase\.(co|com|in)$/.test(host) || /pooler\.supabase\.com$/.test(host)) {
    throw new Error(`Refusing to load demo data into a Supabase project (${host}): the demo needs its own throw-away database`);
  }
}

/** Demo data never goes in with NODE_ENV=production, except the hosted preview (IAS_PREVIEW=true). */
export function assertDemoEnvironment(env: NodeJS.ProcessEnv): void {
  if (env.NODE_ENV === 'production' && env.IAS_PREVIEW !== 'true') {
    throw new Error('Demo data is for development, testing and the hosted preview (IAS_PREVIEW=true) only: refusing with NODE_ENV=production');
  }
}

/**
 * Checks, before anything is written, that DATABASE_URL is the demo's own database: empty, or one
 * this app already migrated that holds only demo staff. A database with tables but no migration
 * journal belongs to something else, and one with real staff belongs to a real company; both are
 * refused without running a single migration.
 */
export async function assertDemoTarget(url: string, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  assertDemoEnvironment(env);
  assertDemoDatabaseAllowed(url);
  const handle = createDb(url, { max: 1 });
  try {
    const { rows } = await handle.pool.query<{ tables: string; journal: boolean; staff: boolean }>(
      `SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public')::text AS tables,
              to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS journal,
              to_regclass('public.staff_users') IS NOT NULL AS staff`,
    );
    const state = rows[0]!;
    if (Number(state.tables) > 0 && !state.journal) {
      throw new Error('Refusing to load demo data: this database already holds tables from something else (no migration journal); the demo needs its own empty database');
    }
    if (state.staff) await assertNoRealStaff(handle.pool);
  } finally {
    await handle.close();
  }
}

/** Refuses a database with staff accounts outside the demo domain (a real company's data). */
export async function assertNoRealStaff(pool: Pool): Promise<void> {
  const foreign = await pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM staff_users WHERE lower(email) NOT LIKE '%@' || $1`,
    [DEMO_STAFF_EMAIL_DOMAIN],
  );
  if (Number(foreign.rows[0]?.n ?? 0) > 0) {
    throw new Error('Refusing to load demo data: this database already holds real staff accounts');
  }
}

export interface LoadDemoOptions {
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
}

/**
 * The password the demo accounts get. Hosted preview: SEED_DEMO_PASSWORD from the dashboard, required and
 * checked against the staff password policy (never the password printed in the docs). Local development:
 * SEED_DEMO_PASSWORD when given, otherwise the seed's documented development password.
 */
export function demoSeedPassword(env: NodeJS.ProcessEnv): string | undefined {
  const value = env.SEED_DEMO_PASSWORD?.trim() || undefined;
  if (env.IAS_PREVIEW === 'true') {
    const problem = demoPasswordProblem(value);
    if (problem) throw new Error(`Refusing to prepare the hosted demo: ${problem}`);
  }
  return value;
}

/**
 * Loads the demo set once the migrations are applied. Idempotent: creates it only when absent and
 * never touches real rows. Returns the seed result (`demo: 'created' | 'already_present'`).
 */
export async function loadDemoData(url: string, options: LoadDemoOptions = {}): Promise<SeedResult> {
  const env = options.env ?? process.env;
  const preview = env.IAS_PREVIEW === 'true';
  assertDemoEnvironment(env);
  assertDemoDatabaseAllowed(url);
  const password = demoSeedPassword(env);
  const handle = createDb(url, { max: 2 });
  try {
    await assertNoRealStaff(handle.pool);
    // Files of the hosted demo live in this database (STORAGE_DRIVER=database, lib/storage.ts).
    if (env.STORAGE_DRIVER === 'database') await handle.pool.query(DEMO_FILES_TABLE_SQL);
    // seed() keeps its own NODE_ENV=production refusal; the hosted preview is the one sanctioned exception.
    return await seed(handle.db, {
      demo: true,
      nodeEnv: preview ? undefined : env.NODE_ENV,
      ...(password ? { password } : {}),
      log: options.log,
    });
  } finally {
    await handle.close();
  }
}
