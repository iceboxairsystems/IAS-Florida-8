import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts', 'src/worker.ts', 'src/db/migrate.ts', 'src/db/seed-cli.ts', 'src/db/provision.ts', 'src/scripts/create-owner.ts', 'src/scripts/backup.ts', 'src/scripts/restore.ts', 'src/scripts/demo-preflight.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // One self-contained file per entry. With code splitting the entry bodies move to dist/chunk-*.js,
  // so `import.meta.url` no longer equals process.argv[1]: the CLIs (migrate, seed, provision,
  // create-owner, backup, restore) silently did nothing and resource lookups relative to the file
  // (guards.sql, drizzle/) pointed at the wrong folder. Verified by test/dist-cli.test.ts.
  splitting: false,
  // Bundle the workspace package; keep real dependencies external.
  noExternal: ['@ias/shared'],
});
