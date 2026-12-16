/**
 * Daily encrypted database backups (worker task at 3:00 AM local, or on demand).
 *
 *   pg_dump --format=custom --schema=public --schema=drizzle  →  AES-256-GCM (backup-crypto.ts)  →  temp file (sha256 + size)
 *     →  upload to BACKUP_S3_BUCKET as backups/YYYY/MM/DD/ias-<UTC timestamp>.dump.enc
 *     →  record in backup_runs  →  delete files older than BACKUP_RETENTION_DAYS (always keeping the newest 7)
 *     →  ping BACKUP_HEARTBEAT_URL (monitoring)
 *
 * Only the application's schemas are dumped (public: the tables, guards and
 * their functions; drizzle: the migrations journal): a Supabase project also
 * holds auth, storage, realtime, vault, extensions and event triggers that
 * belong to the platform, cannot be restored by `postgres` into another project
 * or a plain PostgreSQL, and are recreated by Supabase itself. The database
 * password never appears on the pg_dump command line (it goes in PGPASSWORD),
 * and DATABASE_SSL_CA becomes PGSSLROOTCERT so `sslmode=verify-full` works for
 * pg_dump/pg_restore too. Destinations: BACKUP_S3_BUCKET (S3/R2), or the Supabase bucket
 * SUPABASE_BACKUPS_BUCKET when STORAGE_DRIVER=supabase. Without either,
 * development machines keep backups in .local/backups; production refuses to
 * run. Restore: see src/scripts/restore.ts and docs/OPERATIONS.md.
 */
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { desc, eq } from 'drizzle-orm';
import type { AppConfig } from '../config';
import { decodePem, type DbOrTx } from '../db/client';
import { backupRuns } from '../db/schema';
import { createSupabaseStorageClient, SupabaseStorageError, type FetchLike, type SupabaseStorageClient } from '../lib/storage';
import type { Logger } from '../modules/notifications/providers';
import { createDecryptStream, createEncryptStream } from './backup-crypto';

const DAY = 24 * 60 * 60 * 1000;
export const BACKUP_PREFIX = 'backups/';
/** What a backup holds: the application's schemas only (see the file comment). */
export const BACKUP_SCHEMAS = ['public', 'drizzle'] as const;
/** Never prune below this many files, even if they are all old (e.g. backups failing for weeks). */
export const KEEP_AT_LEAST = 7;

export interface BackupObject {
  key: string;
  size: number;
  lastModified: Date;
}

/** Where encrypted backup files live. */
export interface BackupStore {
  readonly description: string;
  put(key: string, filePath: string, info: { size: number; sha256: string }): Promise<void>;
  list(prefix: string): Promise<BackupObject[]>;
  remove(key: string): Promise<void>;
  /** Downloads to a local file; returns the sha256 recorded at upload when known. */
  download(key: string, filePath: string): Promise<{ sha256: string | null }>;
}

export function createS3BackupStore(options: {
  bucket: string;
  region: string;
  endpoint?: string | undefined;
  accessKeyId: string;
  secretAccessKey: string;
}): BackupStore {
  const client = new S3Client({
    region: options.region,
    ...(options.endpoint ? { endpoint: options.endpoint } : {}),
    credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
  });
  const Bucket = options.bucket;
  return {
    description: `s3://${Bucket}`,
    async put(key, filePath, info) {
      await client.send(
        new PutObjectCommand({
          Bucket,
          Key: key,
          Body: createReadStream(filePath),
          ContentLength: info.size,
          ContentType: 'application/octet-stream',
          Metadata: { sha256: info.sha256, format: 'IASBKP01' },
        }),
      );
    },
    async list(prefix) {
      const out: BackupObject[] = [];
      let token: string | undefined;
      do {
        const page = await client.send(new ListObjectsV2Command({ Bucket, Prefix: prefix, ContinuationToken: token }));
        for (const o of page.Contents ?? []) {
          if (o.Key) out.push({ key: o.Key, size: o.Size ?? 0, lastModified: o.LastModified ?? new Date(0) });
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return out;
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
    async download(key, filePath) {
      const res = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      if (!res.Body) throw new Error(`Empty response for ${key}`);
      await pipeline(res.Body as Readable, createWriteStream(filePath, { mode: 0o600 }));
      return { sha256: res.Metadata?.sha256 ?? null };
    },
  };
}

/** Checksum and size recorded next to each backup (Supabase objects have no custom metadata we rely on). */
const SIDECAR_SUFFIX = '.sha256';

/**
 * The UTC time in a backup's key (`…/ias-20261201T080000Z.dump.enc`), or null.
 * Used when the store reports no modification time, so retention never treats
 * a backup as infinitely old.
 */
export function dateFromBackupKey(key: string): Date | null {
  const match = /ias-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.dump\.enc(?:\.sha256)?$/.exec(key);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  const date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Supabase Storage (private bucket, service_role key). The file is read into
 * memory for the upload (a dump of this database is a few megabytes; Supabase's
 * per-file limit is 50 MB on the free plan, 5 GB on Pro).
 */
export function createSupabaseBackupStore(options: {
  url: string;
  serviceRoleKey: string;
  bucket: string;
  fetch?: FetchLike;
  client?: SupabaseStorageClient;
}): BackupStore {
  const client =
    options.client ??
    createSupabaseStorageClient({ url: options.url, serviceRoleKey: options.serviceRoleKey, ...(options.fetch ? { fetch: options.fetch } : {}) });
  const bucket = options.bucket;
  return {
    description: `supabase://${bucket}`,
    async put(key, filePath, info) {
      await client.upload(bucket, key, await readFile(filePath), 'application/octet-stream');
      const sidecar = JSON.stringify({ sha256: info.sha256, size: info.size, format: 'IASBKP01' });
      await client.upload(bucket, `${key}${SIDECAR_SUFFIX}`, Buffer.from(sidecar), 'application/json');
    },
    async list(prefix) {
      return (await client.list(bucket, prefix))
        .filter((o) => !o.key.endsWith(SIDECAR_SUFFIX))
        .map((o) => ({ key: o.key, size: o.size ?? 0, lastModified: o.updatedAt ?? dateFromBackupKey(o.key) ?? new Date(0) }));
    },
    async remove(key) {
      await client.remove(bucket, key);
      await client.remove(bucket, `${key}${SIDECAR_SUFFIX}`);
    },
    async download(key, filePath) {
      await writeFile(filePath, await client.download(bucket, key), { mode: 0o600 });
      try {
        const meta = JSON.parse((await client.download(bucket, `${key}${SIDECAR_SUFFIX}`)).toString('utf8')) as { sha256?: unknown };
        return { sha256: typeof meta.sha256 === 'string' ? meta.sha256 : null };
      } catch (err) {
        if (err instanceof SupabaseStorageError && err.status === 404) return { sha256: null };
        throw err;
      }
    },
  };
}

/** Development only: a folder on this machine. */
export function createLocalBackupStore(dir: string): BackupStore {
  const root = path.resolve(dir);
  const full = (key: string) => {
    const p = path.resolve(root, key);
    if (!p.startsWith(root + path.sep)) throw new Error('Invalid backup key');
    return p;
  };
  return {
    description: root,
    async put(key, filePath) {
      await mkdir(path.dirname(full(key)), { recursive: true });
      await copyFile(filePath, full(key));
    },
    async list(prefix) {
      const out: BackupObject[] = [];
      const walk = async (rel: string) => {
        const entries = await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
        for (const e of entries) {
          const child = rel ? `${rel}/${e.name}` : e.name;
          if (e.isDirectory()) await walk(child);
          else if (child.startsWith(prefix)) {
            const s = await stat(path.join(root, child));
            out.push({ key: child, size: s.size, lastModified: s.mtime });
          }
        }
      };
      await walk('');
      return out;
    },
    async remove(key) {
      await rm(full(key), { force: true });
    },
    async download(key, filePath) {
      await copyFile(full(key), filePath);
      return { sha256: null };
    },
  };
}

/** Where backups go with this configuration: an explicit S3 bucket wins, then the Supabase bucket, then a local folder (development). */
export function backupDestination(config: AppConfig): 's3' | 'supabase' | 'local' | null {
  if (config.BACKUP_S3_BUCKET) return 's3';
  if (config.STORAGE_DRIVER === 'supabase') return 'supabase';
  return config.NODE_ENV === 'production' ? null : 'local';
}

/** The configured store, or null when backups can't run (production without a bucket). */
export function createBackupStore(config: AppConfig, deps: { fetch?: FetchLike } = {}): BackupStore | null {
  switch (backupDestination(config)) {
    case 's3': {
      const accessKeyId = config.BACKUP_S3_ACCESS_KEY_ID ?? config.S3_ACCESS_KEY_ID;
      const secretAccessKey = config.BACKUP_S3_SECRET_ACCESS_KEY ?? config.S3_SECRET_ACCESS_KEY;
      if (!accessKeyId || !secretAccessKey) {
        throw new Error('Backups need BACKUP_S3_ACCESS_KEY_ID / BACKUP_S3_SECRET_ACCESS_KEY (or the S3_* keys)');
      }
      return createS3BackupStore({
        bucket: config.BACKUP_S3_BUCKET!,
        region: config.S3_REGION,
        endpoint: config.S3_ENDPOINT,
        accessKeyId,
        secretAccessKey,
      });
    }
    case 'supabase': {
      if (!config.SUPABASE_URL || !config.SUPABASE_SERVICE_ROLE_KEY) {
        throw new Error('Backups to Supabase need SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
      }
      return createSupabaseBackupStore({
        url: config.SUPABASE_URL,
        serviceRoleKey: config.SUPABASE_SERVICE_ROLE_KEY,
        bucket: config.SUPABASE_BACKUPS_BUCKET,
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
      });
    }
    case 'local':
      return createLocalBackupStore(path.resolve(config.STORAGE_LOCAL_DIR, '..', 'backups'));
    case null:
      return null;
  }
}

export function isBackupConfigured(config: AppConfig): boolean {
  return Boolean(config.BACKUP_ENCRYPTION_KEY && backupDestination(config) !== null);
}

/** backups/2026/12/01/ias-20261201T080000Z.dump.enc (UTC). */
export function backupKey(at: Date): string {
  const iso = at.toISOString();
  const [y, m, d] = [iso.slice(0, 4), iso.slice(5, 7), iso.slice(8, 10)];
  const stamp = `${y}${m}${d}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
  return `${BACKUP_PREFIX}${y}/${m}/${d}/ias-${stamp}.dump.enc`;
}

export function pgBinary(config: Pick<AppConfig, 'PG_BIN_DIR'>, name: 'pg_dump' | 'pg_restore'): string {
  return config.PG_BIN_DIR ? path.join(config.PG_BIN_DIR, name) : name;
}

/** Splits the password out of a connection URL so it can travel in PGPASSWORD instead of argv. */
export function connectionForCli(databaseUrl: string): { url: string; env: Record<string, string>; password: string | null } {
  const u = new URL(databaseUrl);
  const password = u.password ? decodeURIComponent(u.password) : null;
  u.password = '';
  return { url: u.toString(), env: password ? { PGPASSWORD: password } : {}, password };
}

function redact(message: string, secret: string | null): string {
  return secret ? message.split(secret).join('***') : message;
}

/**
 * libpq's TLS trust for pg_dump/pg_restore: the app verifies the server with DATABASE_SSL_CA
 * (PEM or base64) in memory, libpq wants a file, so the CA goes to a 0600 temp file named by
 * PGSSLROOTCERT for the life of the command. Without a CA nothing is set (libpq then reads
 * `sslrootcert=` from the URL or ~/.postgresql/root.crt, as usual).
 */
export async function pgCliTlsEnv(sslCa: string | undefined): Promise<{ env: Record<string, string>; cleanup: () => Promise<void> }> {
  if (!sslCa?.trim()) return { env: {}, cleanup: async () => undefined };
  const dir = await mkdtemp(path.join(tmpdir(), 'ias-pg-ca-'));
  const file = path.join(dir, 'root.crt');
  await writeFile(file, `${decodePem(sslCa).trim()}\n`, { mode: 0o600 });
  return { env: { PGSSLROOTCERT: file }, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** Runs pg_dump and writes the encrypted dump to `outFile`. Returns its size and sha256. */
export async function dumpEncrypted(options: {
  databaseUrl: string;
  keyBase64: string;
  pgDump: string;
  outFile: string;
  /** DATABASE_SSL_CA, for `sslmode=verify-full` URLs. */
  sslCa?: string | undefined;
}): Promise<{ size: number; sha256: string }> {
  const conn = connectionForCli(options.databaseUrl);
  const tls = await pgCliTlsEnv(options.sslCa);
  try {
    return await dumpEncryptedWith(options, conn, { ...process.env, ...conn.env, ...tls.env });
  } finally {
    await tls.cleanup();
  }
}

async function dumpEncryptedWith(
  options: { keyBase64: string; pgDump: string; outFile: string },
  conn: ReturnType<typeof connectionForCli>,
  env: NodeJS.ProcessEnv,
): Promise<{ size: number; sha256: string }> {
  const child = spawn(
    options.pgDump,
    ['--format=custom', '--compress=6', '--no-owner', '--no-privileges', ...BACKUP_SCHEMAS.map((schema) => `--schema=${schema}`), `--dbname=${conn.url}`],
    { env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let stderr = '';
  child.stderr.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString('utf8')).slice(-4000);
  });
  const exited = new Promise<number>((resolve, reject) => {
    child.on('error', (err) => reject(new Error(`Could not run ${options.pgDump}: ${err.message}`)));
    child.on('close', (code) => resolve(code ?? 1));
  });

  const hash = createHash('sha256');
  let size = 0;
  const tap = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      hash.update(chunk);
      size += chunk.length;
      cb(null, chunk);
    },
  });
  const [, code] = await Promise.all([
    pipeline(child.stdout, createEncryptStream(options.keyBase64), tap, createWriteStream(options.outFile, { mode: 0o600 })),
    exited,
  ]);
  if (code !== 0) throw new Error(redact(`pg_dump failed (exit ${code}): ${stderr.trim() || 'no details'}`, conn.password));
  // Header + tag alone are 36 bytes; a real dump is far larger.
  if (size < 200) throw new Error('pg_dump produced an empty backup');
  return { size, sha256: hash.digest('hex') };
}

/** Deletes backups older than the retention window, keeping at least KEEP_AT_LEAST newest files. */
export async function pruneBackups(store: BackupStore, retentionDays: number, now: Date): Promise<string[]> {
  const files = (await store.list(BACKUP_PREFIX))
    .filter((o) => o.key.endsWith('.dump.enc'))
    .sort((a, b) => b.lastModified.getTime() - a.lastModified.getTime());
  const cutoff = now.getTime() - retentionDays * DAY;
  const old = files.slice(KEEP_AT_LEAST).filter((o) => o.lastModified.getTime() < cutoff);
  for (const o of old) await store.remove(o.key);
  return old.map((o) => o.key);
}

async function heartbeat(url: string | undefined, ok: boolean, log: Logger): Promise<void> {
  if (!url) return;
  const target = ok ? url : `${url.replace(/\/+$/, '')}/fail`;
  try {
    await fetch(target, { method: 'GET', signal: AbortSignal.timeout(10_000) });
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'backup heartbeat ping failed');
  }
}

export interface BackupDeps {
  config: AppConfig;
  db: DbOrTx;
  log: Logger;
  /** Override the destination (tests); default from config. */
  store?: BackupStore | null;
  now?: Date;
  trigger?: 'schedule' | 'manual' | 'cli';
}

export interface BackupResult {
  id: string;
  storageKey: string;
  byteSize: number;
  sha256: string;
  pruned: string[];
}

export async function runBackup(deps: BackupDeps): Promise<BackupResult> {
  const { config, db, log } = deps;
  const now = deps.now ?? new Date();
  const [run] = await db.insert(backupRuns).values({ startedAt: now, trigger: deps.trigger ?? 'schedule' }).returning({ id: backupRuns.id });
  const tmp = path.join(tmpdir(), `ias-backup-${randomUUID()}.dump.enc`);
  const password = connectionForCli(config.DATABASE_URL).password;
  try {
    if (!config.BACKUP_ENCRYPTION_KEY) throw new Error('Backups are not configured: BACKUP_ENCRYPTION_KEY is missing');
    const store = deps.store !== undefined ? deps.store : createBackupStore(config);
    if (!store) throw new Error('Backups are not configured: BACKUP_S3_BUCKET is missing (or use STORAGE_DRIVER=supabase)');

    const storageKey = backupKey(now);
    const { size, sha256 } = await dumpEncrypted({
      databaseUrl: config.DATABASE_URL,
      keyBase64: config.BACKUP_ENCRYPTION_KEY,
      pgDump: pgBinary(config, 'pg_dump'),
      outFile: tmp,
      sslCa: config.DATABASE_SSL_CA,
    });
    await store.put(storageKey, tmp, { size, sha256 });
    await db
      .update(backupRuns)
      .set({ finishedAt: new Date(), ok: true, storageKey, byteSize: size, sha256, error: null })
      .where(eq(backupRuns.id, run!.id));
    log.info({ storageKey, size, store: store.description }, 'backup uploaded');

    let pruned: string[] = [];
    try {
      pruned = await pruneBackups(store, config.BACKUP_RETENTION_DAYS, now);
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'could not prune old backups');
    }
    await heartbeat(config.BACKUP_HEARTBEAT_URL, true, log);
    return { id: run!.id, storageKey, byteSize: size, sha256, pruned };
  } catch (err) {
    const message = redact((err as Error)?.message ?? String(err), password).slice(0, 2000);
    await db.update(backupRuns).set({ finishedAt: new Date(), ok: false, error: message }).where(eq(backupRuns.id, run!.id));
    await heartbeat(config.BACKUP_HEARTBEAT_URL, false, log);
    throw new Error(message);
  } finally {
    await rm(tmp, { force: true });
  }
}

/** Decrypts a backup file to a pg_dump archive. Only trust `outFile` if this resolves. */
export async function decryptBackupFile(keyBase64: string, inFile: string, outFile: string): Promise<void> {
  try {
    await pipeline(createReadStream(inFile), createDecryptStream(keyBase64), createWriteStream(outFile, { mode: 0o600 }));
  } catch (err) {
    await rm(outFile, { force: true });
    throw err;
  }
}

export async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Latest backups for the owner's screen. */
export async function listBackupRuns(db: DbOrTx, limit = 30) {
  return db.select().from(backupRuns).orderBy(desc(backupRuns.startedAt)).limit(limit);
}

/**
 * The archive's table of contents without the `public` schema object itself: every target
 * database already has `public` (on Supabase it is owned by the platform), so creating,
 * dropping or commenting it would stop the restore. Everything in it is kept.
 */
export function restoreList(listing: string): string {
  return listing
    .split('\n')
    .filter((line) => !/^\d+; \d+ \d+ (SCHEMA - public|COMMENT - SCHEMA public|ACL - SCHEMA public)(\s|$)/.test(line))
    .join('\n');
}

/** Runs a pg tool, resolving with its stdout; the password never appears in an error. */
function runPgTool(binary: string, args: string[], env: NodeJS.ProcessEnv, password: string | null): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(binary, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString('utf8')).slice(-4000);
    });
    child.on('error', (err) => reject(new Error(`Could not run ${binary}: ${err.message}`)));
    child.on('close', (code) =>
      code === 0 ? resolve(stdout) : reject(new Error(redact(`${path.basename(binary)} failed (exit ${code}): ${stderr.trim()}`, password))),
    );
  });
}

/**
 * Restores a decrypted pg_dump archive into `targetUrl` with pg_restore
 * (no owners/privileges, one transaction, stop on the first error). The
 * archive holds the application schemas only, so the target can be an empty
 * database on any PostgreSQL 17 or a fresh Supabase project: `public` is used
 * as it exists there (see `restoreList`), `drizzle` is created by the archive.
 * `clean` drops the archive's objects first: only for replacing a damaged database.
 */
export async function restoreDump(options: {
  dumpFile: string;
  targetUrl: string;
  pgRestore: string;
  clean?: boolean;
  /** CA that signed the target's certificate, for `sslmode=verify-full` targets (default: none; `sslrootcert=` in the URL also works). */
  sslCa?: string | undefined;
}): Promise<void> {
  const conn = connectionForCli(options.targetUrl);
  const tls = await pgCliTlsEnv(options.sslCa);
  const work = await mkdtemp(path.join(tmpdir(), 'ias-restore-list-'));
  try {
    const env = { ...process.env, ...conn.env, ...tls.env };
    const listFile = path.join(work, 'restore.list');
    await writeFile(listFile, restoreList(await runPgTool(options.pgRestore, ['--list', options.dumpFile], env, conn.password)), { mode: 0o600 });
    const args = ['--no-owner', '--no-privileges', '--exit-on-error', '--single-transaction', `--use-list=${listFile}`, `--dbname=${conn.url}`];
    if (options.clean) args.push('--clean', '--if-exists');
    args.push(options.dumpFile);
    await runPgTool(options.pgRestore, args, env, conn.password);
  } finally {
    await rm(work, { recursive: true, force: true });
    await tls.cleanup();
  }
}
