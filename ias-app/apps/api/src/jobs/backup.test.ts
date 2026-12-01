import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Writable } from 'node:stream';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, testConfig, type TestContext } from '../../test/helpers';
import { backupRuns } from '../db/schema';
import type { Logger } from '../modules/notifications/providers';
import { BACKUP_HEADER_BYTES, BACKUP_MAGIC, createDecryptStream, createEncryptStream } from './backup-crypto';
import {
  KEEP_AT_LEAST,
  backupKey,
  connectionForCli,
  createLocalBackupStore,
  decryptBackupFile,
  pruneBackups,
  restoreDump,
  runBackup,
  sha256File,
  type BackupObject,
  type BackupStore,
} from './backup';

const KEY = randomBytes(32).toString('base64');
const silent: Logger = { info: () => {}, warn: () => {}, error: () => {} };

async function collect(input: Buffer[], transform: NodeJS.ReadWriteStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  await pipeline(
    Readable.from(input),
    transform,
    new Writable({
      write(chunk: Buffer, _enc, cb) {
        chunks.push(chunk);
        cb();
      },
    }),
  );
  return Buffer.concat(chunks);
}

const encrypt = (data: Buffer, chunkSize = 1000) => {
  const parts: Buffer[] = [];
  for (let i = 0; i < data.length; i += chunkSize) parts.push(data.subarray(i, i + chunkSize));
  return collect(parts, createEncryptStream(KEY));
};
const decrypt = (data: Buffer, key = KEY, chunkSize = 777) => {
  const parts: Buffer[] = [];
  for (let i = 0; i < data.length; i += chunkSize) parts.push(data.subarray(i, i + chunkSize));
  return collect(parts, createDecryptStream(key));
};

describe('backup encryption (AES-256-GCM stream)', () => {
  it('round-trips data of any size and chunking', async () => {
    for (const size of [0, 1, 15, 16, 17, 4096, 300_000]) {
      const plain = randomBytes(size);
      const sealed = await encrypt(plain, 999);
      expect(sealed.length).toBe(BACKUP_HEADER_BYTES + size + 16);
      expect(sealed.subarray(0, 8).equals(BACKUP_MAGIC)).toBe(true);
      for (const chunk of [1, 5, 16, 20, 777, 1 << 20]) expect((await decrypt(sealed, KEY, chunk)).equals(plain)).toBe(true);
    }
  });

  it('uses a fresh IV per file', async () => {
    const plain = Buffer.from('same data');
    const a = await encrypt(plain);
    const b = await encrypt(plain);
    expect(a.subarray(8, 20).equals(b.subarray(8, 20))).toBe(false);
    expect(a.equals(b)).toBe(false);
  });

  it('rejects a tampered, truncated, foreign or wrongly-keyed file', async () => {
    const sealed = await encrypt(randomBytes(5000));
    for (const offset of [3, 10, 100, sealed.length - 1]) {
      const bad = Buffer.from(sealed);
      bad[offset] = bad[offset]! ^ 0x01;
      await expect(decrypt(bad)).rejects.toThrow();
    }
    await expect(decrypt(sealed.subarray(0, sealed.length - 5))).rejects.toThrow(/integrity|truncated/);
    await expect(decrypt(sealed.subarray(0, 10))).rejects.toThrow(/truncated/);
    await expect(decrypt(sealed, randomBytes(32).toString('base64'))).rejects.toThrow(/integrity check/);
    await expect(decrypt(Buffer.concat([Buffer.from('PGDMP___'), sealed.subarray(8)]))).rejects.toThrow(/not an IAS Florida backup/);
  });

  it('refuses a key that is not 32 bytes', () => {
    expect(() => createEncryptStream(randomBytes(16).toString('base64'))).toThrow(/32 bytes/);
  });
});

describe('backup helpers', () => {
  it('names files by UTC date', () => {
    expect(backupKey(new Date('2026-12-01T08:00:05.123Z'))).toBe('backups/2026/12/01/ias-20261201T080005Z.dump.enc');
  });

  it('keeps the database password off the command line', () => {
    const c = connectionForCli('postgres://ias:s3cr%40t@db.example.com:5432/ias?sslmode=require');
    expect(c.url).toBe('postgres://ias@db.example.com:5432/ias?sslmode=require');
    expect(c.env).toEqual({ PGPASSWORD: 's3cr@t' });
  });

  it('prunes files past retention but always keeps the newest ones', async () => {
    const now = new Date('2026-12-31T08:00:00Z');
    const day = 24 * 60 * 60 * 1000;
    let files: BackupObject[] = Array.from({ length: 50 }, (_, i) => ({
      key: `backups/x/ias-${i}.dump.enc`,
      size: 1,
      lastModified: new Date(now.getTime() - i * day),
    }));
    files.push({ key: 'backups/notes.txt', size: 1, lastModified: new Date(0) });
    const store: BackupStore = {
      description: 'memory',
      put: async () => {},
      list: async () => files,
      remove: async (key) => void (files = files.filter((f) => f.key !== key)),
      download: async () => ({ sha256: null }),
    };
    const removed = await pruneBackups(store, 35, now);
    expect(removed).toHaveLength(14); // days 36..49
    expect(files.some((f) => f.key === 'backups/notes.txt')).toBe(true);
    expect(files.filter((f) => f.key.endsWith('.dump.enc'))).toHaveLength(36);

    // All old (backups failing for weeks): never below KEEP_AT_LEAST.
    files = Array.from({ length: 10 }, (_, i) => ({ key: `backups/old-${i}.dump.enc`, size: 1, lastModified: new Date(now.getTime() - (100 + i) * day) }));
    await pruneBackups(store, 35, now);
    expect(files).toHaveLength(KEEP_AT_LEAST);
  });
});

describe('runBackup (pg_dump integration)', () => {
  let t: TestContext;
  let dir: string;
  beforeAll(async () => {
    t = await setupTestApp();
  });
  beforeEach(async () => {
    await t.reset();
    dir = mkdtempSync(path.join(tmpdir(), 'ias-backups-'));
  });
  afterAll(async () => t.close());

  it('dumps, encrypts, stores and records a backup that restores into a fresh database', async () => {
    await t.customer({ displayName: 'Backup Drill Customer' });
    const config = testConfig({ BACKUP_ENCRYPTION_KEY: KEY });
    const store = createLocalBackupStore(dir);
    const result = await runBackup({ config, db: t.db, log: silent, store, trigger: 'manual', now: new Date('2026-12-01T08:00:00Z') });

    expect(result.storageKey).toBe('backups/2026/12/01/ias-20261201T080000Z.dump.enc');
    const file = path.join(dir, result.storageKey);
    expect(await sha256File(file)).toBe(result.sha256);
    expect(readFileSync(file).subarray(0, 8).toString()).toBe('IASBKP01');
    expect(readFileSync(file).includes(Buffer.from('Backup Drill Customer'))).toBe(false);
    const [run] = await t.db.select().from(backupRuns);
    expect(run).toMatchObject({ ok: true, trigger: 'manual', storageKey: result.storageKey, sha256: result.sha256, byteSize: result.byteSize });

    // Restore drill: decrypt, then pg_restore into a new database and find the data.
    const dump = path.join(dir, 'restore.dump');
    await decryptBackupFile(KEY, file, dump);
    expect(readFileSync(dump).subarray(0, 5).toString()).toBe('PGDMP');
    const admin = new pg.Client({ connectionString: config.DATABASE_URL });
    await admin.connect();
    const name = `ias_restore_${randomBytes(4).toString('hex')}`;
    await admin.query(`CREATE DATABASE ${name}`);
    try {
      const target = new URL(config.DATABASE_URL);
      target.pathname = `/${name}`;
      await restoreDump({ dumpFile: dump, targetUrl: target.toString(), pgRestore: 'pg_restore' });
      const restored = new pg.Client({ connectionString: target.toString() });
      await restored.connect();
      const rows = await restored.query<{ display_name: string }>('select display_name from customers');
      await restored.end();
      expect(rows.rows.map((r) => r.display_name)).toEqual(['Backup Drill Customer']);
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    }
  });

  it('records a failed run when backups are not configured or pg_dump fails', async () => {
    const store = createLocalBackupStore(dir);
    await expect(runBackup({ config: testConfig(), db: t.db, log: silent, store })).rejects.toThrow(/BACKUP_ENCRYPTION_KEY/);
    const prodNoBucket = { ...testConfig({ BACKUP_ENCRYPTION_KEY: KEY }), NODE_ENV: 'production' as const };
    await expect(runBackup({ config: prodNoBucket, db: t.db, log: silent })).rejects.toThrow(/BACKUP_S3_BUCKET/);
    const badDb = testConfig({ BACKUP_ENCRYPTION_KEY: KEY, DATABASE_URL: 'postgres://ias:topsecretpw@127.0.0.1:54329/does_not_exist_db' });
    const err = await runBackup({ config: badDb, db: t.db, log: silent, store }).catch((e: Error) => e);
    expect(String(err)).toMatch(/pg_dump failed/);
    expect(String(err)).not.toContain('topsecretpw');
    const runs = await t.db.select().from(backupRuns);
    expect(runs).toHaveLength(3);
    expect(runs.every((r) => r.ok === false && r.finishedAt && r.error)).toBe(true);
    expect(runs.some((r) => r.error?.includes('topsecretpw'))).toBe(false);
  });

  it('decryptBackupFile removes partial output on failure', async () => {
    const bad = path.join(dir, 'bad.enc');
    writeFileSync(bad, Buffer.concat([BACKUP_MAGIC, randomBytes(100)]));
    const out = path.join(dir, 'out.dump');
    await expect(decryptBackupFile(KEY, bad, out)).rejects.toThrow();
    expect(() => readFileSync(out)).toThrow();
  });
});
