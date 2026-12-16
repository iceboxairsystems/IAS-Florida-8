/**
 * Restores an encrypted backup (see docs/OPERATIONS.md, "Restore").
 *
 * List the backups in the bucket:
 *   npx tsx --env-file-if-exists=.env src/scripts/restore.ts --list
 *
 * Restore into an EMPTY database (recommended: a new one, then point the app at it). The
 * archive holds only the application's schemas (public, drizzle), so the target can be a
 * fresh Supabase project (session pooler URL) or any empty PostgreSQL 17 database:
 *   npx tsx --env-file-if-exists=.env src/scripts/restore.ts \
 *     --key backups/2026/12/01/ias-20261201T080000Z.dump.enc \
 *     --target "postgres://user:pass@host/ias_restored?sslmode=require"
 *
 * Other options:
 *   --file <path>        use a downloaded .dump.enc instead of --key
 *   --decrypt-only <out> only decrypt to a pg_dump archive (inspect with `pg_restore --list out`)
 *   --clean              drop existing objects in the target first (replacing a damaged database)
 *   --force              allow the target to be the live DATABASE_URL (needs --clean)
 *
 * Steps: download → check sha256 (recorded at upload) → decrypt and verify the
 * AES-GCM tag into a temp file → pg_restore (single transaction, stop on error).
 * Needs BACKUP_ENCRYPTION_KEY (the one used when the backup was made) and the
 * bucket keys; pg_restore must be at least the version that made the dump.
 * DATABASE_SSL_CA (if set) is handed to pg_restore for a `sslmode=verify-full`
 * target signed by the same CA; a different CA goes in the URL (`sslrootcert=`).
 * Afterwards run `npm run db:provision` against the restored database: it
 * records nothing new when the versions match, and (on Supabase) re-applies the
 * hardening and recreates the buckets.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadConfig } from '../config';
import { createBackupStore, decryptBackupFile, pgBinary, restoreDump, sha256File, BACKUP_PREFIX } from '../jobs/backup';

function sameDatabase(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.hostname === y.hostname && (x.port || '5432') === (y.port || '5432') && x.pathname === y.pathname;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      list: { type: 'boolean' },
      key: { type: 'string' },
      file: { type: 'string' },
      target: { type: 'string' },
      'decrypt-only': { type: 'string' },
      clean: { type: 'boolean' },
      force: { type: 'boolean' },
    },
  });
  const config = loadConfig();
  const store = createBackupStore(config);

  if (values.list) {
    if (!store) throw new Error('No backup destination: set BACKUP_S3_BUCKET (S3/R2) or STORAGE_DRIVER=supabase');
    const files = (await store.list(BACKUP_PREFIX)).sort((a, b) => b.lastModified.getTime() - a.lastModified.getTime());
    for (const f of files) console.log(`${f.lastModified.toISOString()}  ${String(f.size).padStart(12)}  ${f.key}`);
    console.log(`${files.length} backup(s) in ${store.description}`);
    return;
  }

  if (!config.BACKUP_ENCRYPTION_KEY) throw new Error('BACKUP_ENCRYPTION_KEY is required to decrypt');
  if (!values.key && !values.file) throw new Error('Pass --key <storage key> or --file <path> (or --list)');
  if (!values['decrypt-only'] && !values.target) throw new Error('Pass --target <database url> or --decrypt-only <out file>');
  if (values.target && sameDatabase(values.target, config.DATABASE_URL) && !(values.force && values.clean)) {
    throw new Error('The target is the live database. Restore into a new database, or pass --clean --force if you really mean to overwrite it.');
  }

  const work = await mkdtemp(path.join(tmpdir(), 'ias-restore-'));
  try {
    let encrypted = values.file ? path.resolve(values.file) : path.join(work, `${randomUUID()}.dump.enc`);
    if (values.key) {
      if (!store) throw new Error('No backup destination: set BACKUP_S3_BUCKET (S3/R2) or STORAGE_DRIVER=supabase');
      console.log(`Downloading ${values.key} from ${store.description}...`);
      const { sha256 } = await store.download(values.key, encrypted);
      const actual = await sha256File(encrypted);
      if (sha256 && sha256 !== actual) throw new Error(`Checksum mismatch: expected ${sha256}, got ${actual}`);
      console.log(`Checksum ${sha256 ? 'verified' : 'computed'}: ${actual}`);
    } else {
      encrypted = path.resolve(values.file!);
      console.log(`sha256 ${await sha256File(encrypted)} (compare with backup_runs.sha256)`);
    }

    const dump = values['decrypt-only'] ? path.resolve(values['decrypt-only']) : path.join(work, 'restore.dump');
    console.log('Decrypting and verifying...');
    await decryptBackupFile(config.BACKUP_ENCRYPTION_KEY, encrypted, dump);
    if (values['decrypt-only']) {
      console.log(`Decrypted archive: ${dump}`);
      return;
    }
    console.log('Restoring with pg_restore...');
    await restoreDump({ dumpFile: dump, targetUrl: values.target!, pgRestore: pgBinary(config, 'pg_restore'), clean: values.clean ?? false, sslCa: config.DATABASE_SSL_CA });
    console.log(
      'Restore finished. Check the data (counts in docs/OPERATIONS.md, section 5), then run `npm run db:provision` against it: ' +
        'it applies any migration newer than the backup and, on Supabase, the hardening and the buckets.',
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(`Restore failed: ${(err as Error).message}`);
    process.exit(1);
  });
}
