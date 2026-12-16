/**
 * The compiled command line (what the container and Render run) must behave like the sources:
 * `node dist/db/migrate.js` refuses to run without DATABASE_URL, creates the tables, loads the demo
 * accounts when asked, is idempotent on a second start, and never loads demo data into a foreign
 * database. Regression test for the tsup code-splitting bug (the entry body lived in a chunk, so
 * the `import.meta.url === argv[1]` guard was false and the command exited 0 doing nothing) and for
 * its sequel (with splitting off, a guarded `main()` in an imported module was inlined into the entry,
 * so its guard became true there and the demo seed ran twice, ending in a unique violation).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const apiRoot = path.resolve(import.meta.dirname, '..');
const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://ias:ias_dev_password@127.0.0.1:54329/ias';
const journal = JSON.parse(readFileSync(path.join(apiRoot, 'drizzle/meta/_journal.json'), 'utf8')) as { entries: unknown[] };

// Built inside apps/api so the bundle finds drizzle/ and src/db/sql/guards.sql the way dist/ does.
let outDir: string;
const databases: string[] = [];

async function freshDatabase(): Promise<string> {
  const name = `ias_cli_${Date.now()}_${randomBytes(3).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  databases.push(name);
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  return url.toString();
}

function runEntry(entry: string, args: string[], env: Record<string, string | undefined>) {
  const clean = { ...process.env } as Record<string, string | undefined>;
  delete clean.DATABASE_URL;
  delete clean.SEED_DEMO;
  delete clean.IAS_PREVIEW;
  delete clean.SEED_DEMO_PASSWORD;
  delete clean.DEMO_MIGRATE_ONLY;
  delete clean.STORAGE_DRIVER;
  const result = spawnSync(process.execPath, [path.join(outDir, entry), ...args], { env: { ...clean, ...env }, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const runMigrate = (env: Record<string, string | undefined>) => runEntry('db/migrate.js', [], env);

async function count(url: string, sql: string): Promise<number> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ n: string }>(sql);
    return Number(rows[0]!.n);
  } finally {
    await client.end();
  }
}

beforeAll(() => {
  outDir = mkdtempSync(path.join(apiRoot, '.dist-cli-test-'));
  execFileSync(path.resolve(apiRoot, '../../node_modules/.bin/tsup'), ['--out-dir', outDir, '--silent'], { cwd: apiRoot, stdio: 'pipe' });
  expect(existsSync(path.join(outDir, 'db/migrate.js'))).toBe(true);
}, 120_000);

afterAll(async () => {
  rmSync(outDir, { recursive: true, force: true });
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  for (const name of databases) await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => undefined);
  await admin.end();
});

describe('compiled dist/db/migrate.js', () => {
  it('refuses to run without DATABASE_URL (exit 1, not a silent exit 0)', () => {
    const { status, stderr, stdout } = runMigrate({});
    expect(status).toBe(1);
    expect(stderr).toMatch(/DATABASE_URL is required/);
    expect(stdout).not.toMatch(/Migrations applied/);
  });

  it('creates the tables and the demo accounts on an empty database, and a second start changes nothing', async () => {
    const url = await freshDatabase();
    const first = runMigrate({ DATABASE_URL: url, SEED_DEMO: 'true' });
    expect(first.stderr).toBe('');
    expect(first.status).toBe(0);
    expect(first.stdout).toMatch(/Migrations applied/);
    expect(first.stdout).toMatch(/Demo data: created/);
    expect(await count(url, `SELECT count(*)::text AS n FROM information_schema.tables WHERE table_schema = 'public'`)).toBeGreaterThanOrEqual(30);
    expect(await count(url, `SELECT count(*)::text AS n FROM drizzle.__drizzle_migrations`)).toBe(journal.entries.length);
    expect(await count(url, `SELECT count(*)::text AS n FROM staff_users WHERE email LIKE '%@demo.iasflorida.com'`)).toBe(4);
    // Integrity guards (src/db/sql/guards.sql): ias_* functions behind the *_guard / *_append_only triggers.
    expect(await count(url, `SELECT count(*)::text AS n FROM pg_proc WHERE proname LIKE 'ias\\_%'`)).toBeGreaterThan(0);
    expect(await count(url, `SELECT count(*)::text AS n FROM pg_trigger WHERE NOT tgisinternal AND (tgname LIKE '%\\_guard' OR tgname LIKE '%\\_append\\_only')`)).toBeGreaterThanOrEqual(6);

    // Hosted preview: refused before anything runs without the dashboard's demo password.
    const noPassword = runMigrate({ DATABASE_URL: url, IAS_PREVIEW: 'true' });
    expect(noPassword.status).toBe(1);
    expect(noPassword.stderr).toMatch(/SEED_DEMO_PASSWORD is missing/);
    expect(noPassword.stdout).not.toMatch(/Migrations applied/);

    const second = runMigrate({ DATABASE_URL: url, IAS_PREVIEW: 'true', SEED_DEMO_PASSWORD: 'orchid-lantern-river-42', STORAGE_DRIVER: 'database' });
    expect(second.stderr).toBe('');
    expect(second.status).toBe(0);
    expect(second.stdout).toMatch(/Migrations applied/);
    expect(second.stdout).toMatch(/Demo data: already present/);
    expect(await count(url, `SELECT count(*)::text AS n FROM staff_users`)).toBe(4);
    expect(await count(url, `SELECT count(*)::text AS n FROM information_schema.tables WHERE table_name = 'demo_files'`)).toBe(1);

    // The customer service only migrates (no password needed, nothing seeded twice).
    const migrateOnly = runMigrate({ DATABASE_URL: url, IAS_PREVIEW: 'true', DEMO_MIGRATE_ONLY: 'true' });
    expect(migrateOnly.status).toBe(0);
    expect(migrateOnly.stdout).toMatch(/Migrations applied/);
    expect(migrateOnly.stdout).not.toMatch(/Demo data/);
    expect(await count(url, `SELECT count(*)::text AS n FROM staff_users`)).toBe(4);
  }, 120_000);

  it('never loads demo data into a Supabase project or next to real staff accounts', async () => {
    const supabase = runMigrate({ DATABASE_URL: 'postgres://postgres.ref:pw@aws-0-us-east-1.pooler.supabase.com:5432/postgres', IAS_PREVIEW: 'true' });
    expect(supabase.status).toBe(1);
    expect(supabase.stderr).toMatch(/Refusing to load demo data into a Supabase project/);

    const url = await freshDatabase();
    expect(runMigrate({ DATABASE_URL: url }).status).toBe(0);
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    await client.query(
      `INSERT INTO staff_users (name, email, role, language, active) VALUES ('Real Owner', 'owner@realcompany.com', 'owner', 'en', true)`,
    );
    await client.end();
    const guarded = runMigrate({ DATABASE_URL: url, SEED_DEMO: 'true' });
    expect(guarded.status).toBe(1);
    expect(guarded.stderr).toMatch(/already holds real staff accounts/);
    expect(guarded.stdout).not.toMatch(/Migrations applied/);
    expect(await count(url, `SELECT count(*)::text AS n FROM staff_users`)).toBe(1);

    // Another application's database (tables, no migration journal): refused before any migration.
    const other = await freshDatabase();
    const client2 = new pg.Client({ connectionString: other });
    await client2.connect();
    await client2.query(`CREATE TABLE orders (id serial PRIMARY KEY, total numeric)`);
    await client2.end();
    const foreign = runMigrate({ DATABASE_URL: other, IAS_PREVIEW: 'true' });
    expect(foreign.status).toBe(1);
    expect(foreign.stderr).toMatch(/tables from something else/);
    expect(await count(other, `SELECT count(*)::text AS n FROM information_schema.tables WHERE table_schema = 'public'`)).toBe(1);

    // Production without the preview flag never takes demo data, even on an empty database.
    const empty = await freshDatabase();
    const production = runMigrate({ DATABASE_URL: empty, SEED_DEMO: 'true', NODE_ENV: 'production' });
    expect(production.status).toBe(1);
    expect(production.stderr).toMatch(/refusing with NODE_ENV=production/);
    expect(await count(empty, `SELECT count(*)::text AS n FROM information_schema.tables WHERE table_schema = 'public'`)).toBe(0);
  }, 120_000);

  it('bundles no guarded command line into the migrate and seed entries (what made the seed run twice)', () => {
    for (const entry of ['db/migrate.js', 'db/seed-cli.js']) {
      const source = readFileSync(path.join(outDir, entry), 'utf8');
      expect(source, entry).not.toMatch(/process\.argv\[1\]/);
    }
  });

  it('compiled seed command refuses to run without DATABASE_URL and never seeds a Supabase project', () => {
    const missing = runEntry('db/seed-cli.js', [], {});
    expect(missing.status).toBe(1);
    expect(missing.stderr).toMatch(/DATABASE_URL is required/);

    const supabase = runEntry('db/seed-cli.js', [], { DATABASE_URL: 'postgres://postgres:pw@db.abcdefghijklmnop.supabase.co:5432/postgres', SEED_DEMO: 'true' });
    expect(supabase.status).toBe(1);
    expect(supabase.stderr).toMatch(/Refusing to load demo data into a Supabase project/);
  });

  it('compiled provision command prints its usage without touching a database', () => {
    const help = runEntry('db/provision.js', ['--help'], {});
    expect(help.status).toBe(0);
    expect(help.stdout).toMatch(/Usage:/);
    expect(help.stdout).not.toMatch(/Migrations applied|Demo data/);
  });
});
