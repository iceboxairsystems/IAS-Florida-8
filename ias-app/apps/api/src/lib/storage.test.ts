/**
 * Supabase Storage driver and backup store, against a fake fetch (no network).
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config';
import { backupDestination, createBackupStore, createSupabaseBackupStore, isBackupConfigured } from '../jobs/backup';
import { assertKey, createStorage, createSupabaseStorage, createSupabaseStorageClient, SupabaseStorageError, type FetchLike } from './storage';

const URL_BASE = 'https://abcdefghijklmnopqrst.supabase.co';
const KEY = 'service-role-key-value';

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Buffer | null;
}

/** Records every request; `respond` decides the answer. */
function fakeFetch(respond: (call: Call) => Response | Promise<Response>): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const raw = init?.body;
    const body = raw == null ? null : typeof raw === 'string' ? Buffer.from(raw) : Buffer.from(raw as Uint8Array);
    const call: Call = { method: init?.method ?? 'GET', url: input, headers, body };
    calls.push(call);
    return respond(call);
  };
  return { fetch: fetchImpl, calls };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

describe('Supabase Storage client', () => {
  it('uploads with the service key in both headers, upsert on and the content type', async () => {
    const { fetch, calls } = fakeFetch(() => json({ Key: 'ias-files/jobs/1/a.jpg' }));
    const client = createSupabaseStorageClient({ url: `${URL_BASE}/`, serviceRoleKey: KEY, fetch });
    await client.upload('ias-files', 'jobs/1/a.jpg', Buffer.from('jpeg-bytes'), 'image/jpeg');
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.method).toBe('POST');
    expect(call.url).toBe(`${URL_BASE}/storage/v1/object/ias-files/jobs/1/a.jpg`);
    expect(call.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(call.headers.apikey).toBe(KEY);
    expect(call.headers['x-upsert']).toBe('true');
    expect(call.headers['content-type']).toBe('image/jpeg');
    expect(call.body?.toString()).toBe('jpeg-bytes');
  });

  it('downloads bytes and maps a missing object to a 404 error without leaking the key', async () => {
    const { fetch } = fakeFetch((call) =>
      call.url.endsWith('/present.png')
        ? new Response(new Uint8Array([1, 2, 3]), { status: 200 })
        : json({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 404),
    );
    const client = createSupabaseStorageClient({ url: URL_BASE, serviceRoleKey: KEY, fetch });
    expect([...(await client.download('ias-files', 'present.png'))]).toEqual([1, 2, 3]);
    const err = await client.download('ias-files', 'missing.png').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SupabaseStorageError);
    expect((err as SupabaseStorageError).status).toBe(404);
    expect(String((err as Error).message)).toMatch(/download ias-files\/missing.png failed \(HTTP 404\): Object not found/);
    expect(String((err as Error).message)).not.toContain(KEY);
  });

  it('deleting a missing object is fine; other failures throw', async () => {
    const { fetch, calls } = fakeFetch((call) =>
      call.url.endsWith('/gone.jpg') ? json({ message: 'Object not found' }, 404) : call.url.endsWith('/broken.jpg') ? json({ message: 'boom' }, 500) : json({ message: 'Successfully deleted' }),
    );
    const client = createSupabaseStorageClient({ url: URL_BASE, serviceRoleKey: KEY, fetch });
    await client.remove('ias-files', 'ok.jpg');
    await client.remove('ias-files', 'gone.jpg');
    await expect(client.remove('ias-files', 'broken.jpg')).rejects.toThrow(/HTTP 500/);
    expect(calls.map((c) => c.method)).toEqual(['DELETE', 'DELETE', 'DELETE']);
  });

  it('signs download URLs with the expiry and returns an absolute URL', async () => {
    const { fetch, calls } = fakeFetch(() => json({ signedURL: '/object/sign/ias-files/jobs/1/a.jpg?token=abc' }));
    const client = createSupabaseStorageClient({ url: URL_BASE, serviceRoleKey: KEY, fetch });
    const url = await client.signedUrl('ias-files', 'jobs/1/a.jpg', 300);
    expect(url).toBe(`${URL_BASE}/storage/v1/object/sign/ias-files/jobs/1/a.jpg?token=abc`);
    expect(calls[0]!.url).toBe(`${URL_BASE}/storage/v1/object/sign/ias-files/jobs/1/a.jpg`);
    expect(JSON.parse(calls[0]!.body!.toString())).toEqual({ expiresIn: 300 });
  });

  it('lists recursively through folders, paging, and filters by prefix', async () => {
    const folders: Record<string, unknown[]> = {
      backups: [{ name: '2026', id: null, metadata: null }, { name: 'notes.txt', id: 'n', updated_at: '2026-01-01T00:00:00Z', metadata: { size: 5 } }],
      'backups/2026': [{ name: '11', id: null }, { name: '12', id: null }],
      'backups/2026/11': [{ name: '30', id: null }],
      'backups/2026/11/30': [{ name: 'ias-20261130T080000Z.dump.enc', id: 'a', updated_at: '2026-11-30T08:00:00Z', metadata: { size: 100 } }],
      'backups/2026/12': [{ name: '01', id: null }],
      'backups/2026/12/01': [
        { name: 'ias-20261201T080000Z.dump.enc', id: 'b', updated_at: '2026-12-01T08:00:00Z', metadata: { size: 200 } },
        { name: 'ias-20261201T080000Z.dump.enc.sha256', id: 'c', updated_at: '2026-12-01T08:00:01Z', metadata: { size: 90 } },
      ],
    };
    const { fetch, calls } = fakeFetch((call) => {
      const body = JSON.parse(call.body!.toString()) as { prefix: string; offset: number; limit: number };
      expect(body.limit).toBe(1000);
      return json(body.offset === 0 ? (folders[body.prefix] ?? []) : []);
    });
    const client = createSupabaseStorageClient({ url: URL_BASE, serviceRoleKey: KEY, fetch });
    const all = await client.list('ias-backups', 'backups/');
    expect(all.map((o) => o.key)).toEqual([
      'backups/2026/11/30/ias-20261130T080000Z.dump.enc',
      'backups/2026/12/01/ias-20261201T080000Z.dump.enc',
      'backups/2026/12/01/ias-20261201T080000Z.dump.enc.sha256',
      'backups/notes.txt',
    ]);
    expect(all[1]).toMatchObject({ size: 200, updatedAt: new Date('2026-12-01T08:00:00Z') });
    expect(calls.every((c) => c.url === `${URL_BASE}/storage/v1/object/list/ias-backups`)).toBe(true);

    const december = await client.list('ias-backups', 'backups/2026/12');
    expect(december.map((o) => o.key)).toEqual([
      'backups/2026/12/01/ias-20261201T080000Z.dump.enc',
      'backups/2026/12/01/ias-20261201T080000Z.dump.enc.sha256',
    ]);
  });

  it('pages a folder with more than 1000 entries', async () => {
    const page = (offset: number, n: number) => Array.from({ length: n }, (_, i) => ({ name: `f${offset + i}.bin`, id: `${offset + i}`, metadata: { size: 1 } }));
    const { fetch } = fakeFetch((call) => {
      const body = JSON.parse(call.body!.toString()) as { offset: number };
      return json(body.offset === 0 ? page(0, 1000) : body.offset === 1000 ? page(1000, 3) : []);
    });
    const client = createSupabaseStorageClient({ url: URL_BASE, serviceRoleKey: KEY, fetch });
    expect(await client.list('b', '')).toHaveLength(1003);
  });
});

describe('storage driver "supabase"', () => {
  const config = (overrides: Record<string, string> = {}) =>
    loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://x:y@localhost:5432/db',
      APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      APP_HMAC_KEY: randomBytes(32).toString('base64'),
      STORAGE_DRIVER: 'supabase',
      SUPABASE_URL: URL_BASE,
      SUPABASE_SERVICE_ROLE_KEY: KEY,
      ...overrides,
    });

  it('uses the files bucket from the configuration and checks keys', async () => {
    const { fetch, calls } = fakeFetch((call) => (call.method === 'POST' && call.url.includes('/sign/') ? json({ signedURL: '/object/sign/x?token=t' }) : json({})));
    const storage = createStorage(config({ SUPABASE_FILES_BUCKET: 'my-files' }), { fetch });
    await storage.put('jobs/1/a.jpg', Buffer.from('x'), 'image/jpeg');
    await storage.remove('jobs/1/a.jpg');
    expect(await storage.signedUrl('jobs/1/a.jpg')).toBe(`${URL_BASE}/storage/v1/object/sign/x?token=t`);
    expect(calls.map((c) => c.url)).toEqual([
      `${URL_BASE}/storage/v1/object/my-files/jobs/1/a.jpg`,
      `${URL_BASE}/storage/v1/object/my-files/jobs/1/a.jpg`,
      `${URL_BASE}/storage/v1/object/sign/my-files/jobs/1/a.jpg`,
    ]);
    expect(JSON.parse(calls[2]!.body!.toString())).toEqual({ expiresIn: 300 });
    await expect(storage.get('../etc/passwd')).rejects.toThrow(/Unsafe storage key/);
    await expect(storage.put('Jobs/UPPER.jpg', Buffer.from('x'), 'image/jpeg')).rejects.toThrow(/Unsafe storage key/);
    expect(() => assertKey('a/b..c')).toThrow();
    expect(() => assertKey('jobs/1/a_thumb.jpg')).not.toThrow();
  });

  it('defaults the bucket names and refuses to start without the Supabase variables', () => {
    expect(config().SUPABASE_FILES_BUCKET).toBe('ias-files');
    expect(config().SUPABASE_BACKUPS_BUCKET).toBe('ias-backups');
    const bare = { ...config(), SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined };
    expect(() => createStorage(bare)).toThrow(/SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/);
    expect(() => createSupabaseStorage(createSupabaseStorageClient({ url: URL_BASE, serviceRoleKey: KEY, fetch: fakeFetch(() => json({})).fetch }), 'b')).not.toThrow();
  });

  it('production requires the Supabase variables with STORAGE_DRIVER=supabase', () => {
    const production = (overrides: Record<string, string> = {}) => ({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://ias:secret@db.internal:5432/ias?sslmode=require',
      APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      APP_HMAC_KEY: randomBytes(32).toString('base64'),
      STRIPE_SECRET_KEY: 'sk_live_x',
      STRIPE_WEBHOOK_SECRET: 'whsec_x',
      SMS_PROVIDER: 'twilio',
      EMAIL_PROVIDER: 'smtp',
      STORAGE_DRIVER: 'supabase',
      SUPABASE_URL: URL_BASE,
      SUPABASE_SERVICE_ROLE_KEY: KEY,
      CORS_ORIGINS: 'https://app.iasflorida.com,https://team.iasflorida.com,capacitor://localhost,https://localhost',
      PUBLIC_CLIENT_APP_URL: 'https://app.iasflorida.com',
      PUBLIC_TEAM_APP_URL: 'https://team.iasflorida.com',
      ...overrides,
    });
    expect(loadConfig(production()).STORAGE_DRIVER).toBe('supabase');
    expect(() => loadConfig(production({ SUPABASE_URL: '' }))).toThrow(/SUPABASE_URL/);
    expect(() => loadConfig(production({ SUPABASE_SERVICE_ROLE_KEY: '' }))).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
    expect(() => loadConfig(production({ SUPABASE_URL: 'http://insecure.example' }))).toThrow(/https/);
    expect(() => loadConfig(production({ STORAGE_DRIVER: 'local' }))).toThrow(/STORAGE_DRIVER=s3 or supabase/);
  });
});

describe('Supabase backup store', () => {
  it('uploads the file with a sha256 sidecar, lists without sidecars, downloads with the recorded checksum and removes both', async () => {
    const objects = new Map<string, Buffer>();
    const { fetch, calls } = fakeFetch((call) => {
      const match = /\/storage\/v1\/object\/(?:(list|sign)\/)?ias-backups(?:\/(.*))?$/.exec(call.url);
      if (!match) return json({ message: 'unexpected url' }, 500);
      const key = match[2] ? decodeURIComponent(match[2]) : '';
      if (match[1] === 'list') {
        const { prefix, offset } = JSON.parse(call.body!.toString()) as { prefix: string; offset: number };
        if (offset > 0) return json([]);
        const children = new Map<string, unknown>();
        for (const k of objects.keys()) {
          if (!k.startsWith(prefix ? `${prefix}/` : '')) continue;
          const rest = prefix ? k.slice(prefix.length + 1) : k;
          const [first, ...more] = rest.split('/');
          if (!first) continue;
          children.set(first, more.length ? { name: first, id: null } : { name: first, id: k, updated_at: '2026-12-01T08:00:00Z', metadata: { size: objects.get(k)!.length } });
        }
        return json([...children.values()]);
      }
      if (call.method === 'POST') {
        objects.set(key, call.body!);
        return json({ Key: `ias-backups/${key}` });
      }
      if (call.method === 'GET') return objects.has(key) ? new Response(new Uint8Array(objects.get(key)!), { status: 200 }) : json({ message: 'Object not found' }, 404);
      if (call.method === 'DELETE') return objects.delete(key) ? json({ message: 'Successfully deleted' }) : json({ message: 'Object not found' }, 404);
      return json({ message: 'unexpected' }, 500);
    });
    const store = createSupabaseBackupStore({ url: URL_BASE, serviceRoleKey: KEY, bucket: 'ias-backups', fetch });
    expect(store.description).toBe('supabase://ias-backups');

    const dir = mkdtempSync(path.join(tmpdir(), 'ias-sb-backup-'));
    const file = path.join(dir, 'x.dump.enc');
    writeFileSync(file, Buffer.from('encrypted-bytes'));
    await store.put('backups/2026/12/01/ias-20261201T080000Z.dump.enc', file, { size: 15, sha256: 'abc123' });
    expect([...objects.keys()]).toEqual(['backups/2026/12/01/ias-20261201T080000Z.dump.enc', 'backups/2026/12/01/ias-20261201T080000Z.dump.enc.sha256']);
    expect(JSON.parse(objects.get('backups/2026/12/01/ias-20261201T080000Z.dump.enc.sha256')!.toString())).toEqual({ sha256: 'abc123', size: 15, format: 'IASBKP01' });
    expect(calls[0]!.headers['content-type']).toBe('application/octet-stream');

    const listed = await store.list('backups/');
    expect(listed).toEqual([{ key: 'backups/2026/12/01/ias-20261201T080000Z.dump.enc', size: 15, lastModified: new Date('2026-12-01T08:00:00Z') }]);

    const out = path.join(dir, 'out.dump.enc');
    expect(await store.download('backups/2026/12/01/ias-20261201T080000Z.dump.enc', out)).toEqual({ sha256: 'abc123' });
    expect(readFileSync(out).toString()).toBe('encrypted-bytes');

    objects.delete('backups/2026/12/01/ias-20261201T080000Z.dump.enc.sha256');
    expect(await store.download('backups/2026/12/01/ias-20261201T080000Z.dump.enc', out)).toEqual({ sha256: null });

    await store.remove('backups/2026/12/01/ias-20261201T080000Z.dump.enc');
    expect(objects.size).toBe(0);
    await expect(store.download('backups/2026/12/01/ias-20261201T080000Z.dump.enc', out)).rejects.toThrow(/HTTP 404/);
  });

  it('is chosen by the configuration when STORAGE_DRIVER=supabase and no S3 bucket is set', () => {
    const base = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://ias:secret@db.internal:5432/ias',
      APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      APP_HMAC_KEY: randomBytes(32).toString('base64'),
      STRIPE_SECRET_KEY: 'sk_live_x',
      STRIPE_WEBHOOK_SECRET: 'whsec_x',
      SMS_PROVIDER: 'twilio',
      EMAIL_PROVIDER: 'smtp',
      CORS_ORIGINS: 'https://app.iasflorida.com,capacitor://localhost',
      PUBLIC_CLIENT_APP_URL: 'https://app.iasflorida.com',
      PUBLIC_TEAM_APP_URL: 'https://team.iasflorida.com',
      BACKUP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    };
    const supabase = loadConfig({ ...base, STORAGE_DRIVER: 'supabase', SUPABASE_URL: URL_BASE, SUPABASE_SERVICE_ROLE_KEY: KEY });
    expect(backupDestination(supabase)).toBe('supabase');
    expect(isBackupConfigured(supabase)).toBe(true);
    expect(createBackupStore(supabase)?.description).toBe('supabase://ias-backups');

    const withS3 = loadConfig({ ...base, STORAGE_DRIVER: 'supabase', SUPABASE_URL: URL_BASE, SUPABASE_SERVICE_ROLE_KEY: KEY, BACKUP_S3_BUCKET: 'r2-backups', S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's' });
    expect(backupDestination(withS3)).toBe('s3');
    expect(createBackupStore(withS3)?.description).toBe('s3://r2-backups');

    const s3Only = loadConfig({ ...base, STORAGE_DRIVER: 's3' });
    expect(backupDestination(s3Only)).toBeNull();
    expect(isBackupConfigured(s3Only)).toBe(false);
    expect(createBackupStore(s3Only)).toBeNull();
  });
});
