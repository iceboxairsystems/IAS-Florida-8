import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts', 'src/worker.ts', 'src/db/migrate.ts', 'src/db/seed.ts', 'src/db/provision.ts', 'src/scripts/create-owner.ts', 'src/scripts/backup.ts', 'src/scripts/restore.ts', 'src/scripts/demo-preflight.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // Bundle the workspace package; keep real dependencies external.
  noExternal: ['@ias/shared'],
});
