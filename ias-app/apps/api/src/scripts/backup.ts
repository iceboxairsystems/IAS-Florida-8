/**
 * Runs one encrypted backup now (the worker does this every day at 3:00 AM).
 *
 *   npx tsx --env-file-if-exists=.env src/scripts/backup.ts
 *
 * Needs DATABASE_URL, BACKUP_ENCRYPTION_KEY and a destination: BACKUP_S3_BUCKET
 * (+ S3 keys) or STORAGE_DRIVER=supabase (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 * bucket SUPABASE_BACKUPS_BUCKET); without one, development machines write to .local/backups.
 * pg_dump must be on PATH (or in PG_BIN_DIR) and at least the server's major version.
 * The run is recorded in backup_runs (trigger "cli"). Restore: src/scripts/restore.ts.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { loadConfig } from '../config';
import { createDb } from '../db/client';
import { createBackupStore, runBackup } from '../jobs/backup';

async function main(): Promise<void> {
  const config = loadConfig();
  const log = pino({ level: config.LOG_LEVEL });
  const handle = createDb(config.DATABASE_URL, { max: 2 });
  try {
    const store = createBackupStore(config);
    const result = await runBackup({ config, db: handle.db, log, store, trigger: 'cli' });
    console.log(`Backup stored in ${store?.description ?? '?'}:`);
    console.log(`  key     ${result.storageKey}`);
    console.log(`  size    ${result.byteSize} bytes`);
    console.log(`  sha256  ${result.sha256}`);
    if (result.pruned.length) console.log(`  pruned  ${result.pruned.length} old file(s)`);
  } finally {
    await handle.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(`Backup failed: ${(err as Error).message}`);
    process.exit(1);
  });
}
