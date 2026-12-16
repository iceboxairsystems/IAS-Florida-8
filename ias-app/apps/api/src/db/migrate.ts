/**
 * Command line: applies pending migrations and the integrity guards, then (hosted preview or
 * SEED_DEMO=true) loads the demo data once. Runs from the sources (`npm run db:migrate`,
 * `tsx src/db/migrate.ts`) and from the bundle (`node dist/db/migrate.js`, the container's
 * pre-deploy step).
 *
 * This file runs on load and exports nothing: import ./migrations (schema) or ./demo (demo data)
 * instead. A guarded `main()` in a shared module would run again inside every bundled entry that
 * imports it (tsup inlines imports into each entry), which is how the demo data was once loaded
 * twice from dist/db/migrate.js. Regression test: test/dist-cli.test.ts.
 */
import { createDb } from './client';
import { DEMO_MIGRATE_LOCK_KEY, assertDemoTarget, demoSeedPassword, loadDemoData } from './demo';
import { runMigrations } from './migrations';
import { DEMO_FILES_TABLE_SQL } from '../lib/storage';

async function main(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const url = env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const demo = env.IAS_PREVIEW === 'true' || env.SEED_DEMO === 'true';
  // The hosted demo's customer service only migrates (DEMO_MIGRATE_ONLY=true); the team service seeds.
  const seedDemo = demo && env.DEMO_MIGRATE_ONLY !== 'true';
  // Before writing anything: a demo start only ever migrates its own empty (or already demo) database,
  // and the service that seeds has a demo password that passes the staff policy.
  if (demo) await assertDemoTarget(url, env);
  if (seedDemo) demoSeedPassword(env);
  // One session holds the lock for the whole run: the demo's two services starting together take turns.
  const lock = demo ? createDb(url, { max: 1, statementTimeoutMs: 0 }) : null;
  const lockClient = lock ? await lock.pool.connect() : null;
  try {
    if (lockClient) await lockClient.query('SELECT pg_advisory_lock($1)', [DEMO_MIGRATE_LOCK_KEY]);
    await runMigrations(url);
    console.log('Migrations applied');
    if (lockClient && env.STORAGE_DRIVER === 'database') await lockClient.query(DEMO_FILES_TABLE_SQL);
    // The seed logs "Demo data: created" or "Demo data: already present (kept)".
    if (seedDemo) await loadDemoData(url, { env, log: (line) => console.log(line) });
  } finally {
    if (lockClient) {
      await lockClient.query('SELECT pg_advisory_unlock($1)', [DEMO_MIGRATE_LOCK_KEY]).catch(() => undefined);
      lockClient.release();
    }
    if (lock) await lock.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
