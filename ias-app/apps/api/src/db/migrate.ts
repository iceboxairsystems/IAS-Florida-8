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
import { assertDemoTarget, loadDemoData } from './demo';
import { runMigrations } from './migrations';

async function main(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const url = env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const demo = env.IAS_PREVIEW === 'true' || env.SEED_DEMO === 'true';
  // Before writing anything: a demo start only ever migrates its own empty (or already demo) database.
  if (demo) await assertDemoTarget(url, env);
  await runMigrations(url);
  console.log('Migrations applied');
  // The seed logs "Demo data: created" or "Demo data: already present (kept)".
  if (demo) await loadDemoData(url, { env, log: (line) => console.log(line) });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
