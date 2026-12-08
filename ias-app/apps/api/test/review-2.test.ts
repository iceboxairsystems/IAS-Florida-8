/**
 * Regression tests for the second backend review (docs/SECURITY.md, "Review
 * findings (wave 2)"): database connection settings, the error-localization
 * hook with payloads that are not error bodies, Supabase backups without a
 * modification time and the Management API transport's retries.
 */
import { describe, expect, inject, it } from 'vitest';
import { createDb, statementTimeoutSql } from '../src/db/client';
import { createSupabaseTransport } from '../src/db/provision';
import { createSupabaseBackupStore, dateFromBackupKey } from '../src/jobs/backup';
import { localizeErrorPayload } from '../src/lib/i18n';
import type { SupabaseStorageClient, SupabaseStorageEntry } from '../src/lib/storage';

// ---------------------------------------------------------------------------
// db/client.ts
// ---------------------------------------------------------------------------

describe('database connections (db/client.ts)', () => {
  it('sets statement_timeout on every connection with a plain SET (works through session poolers)', async () => {
    const handle = createDb(inject('databaseUrl'), { max: 2, statementTimeoutMs: 1234 });
    try {
      const [a, b] = await Promise.all([handle.pool.query('SHOW statement_timeout'), handle.pool.query('SHOW statement_timeout')]);
      expect(a.rows).toEqual([{ statement_timeout: '1234ms' }]);
      expect(b.rows).toEqual([{ statement_timeout: '1234ms' }]);
      expect(handle.pool.totalCount).toBe(2);
    } finally {
      await handle.close();
    }
  });

  it('cancels a statement that runs past the timeout and keeps the connection usable', async () => {
    const handle = createDb(inject('databaseUrl'), { max: 1, statementTimeoutMs: 100 });
    try {
      const err = await handle.pool.query('select pg_sleep(3)').catch((e: unknown) => e);
      expect((err as { code?: string }).code).toBe('57014'); // query_canceled
      expect((await handle.pool.query('select 1 as one')).rows).toEqual([{ one: 1 }]);
    } finally {
      await handle.close();
    }
  });

  it('refuses a timeout that is not a whole number of milliseconds, so nothing odd reaches SQL', () => {
    expect(statementTimeoutSql(30_000)).toBe('SET statement_timeout = 30000');
    expect(statementTimeoutSql(0)).toBe('SET statement_timeout = 0');
    for (const bad of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY]) {
      expect(() => statementTimeoutSql(bad)).toThrow(/whole number of milliseconds/);
      expect(() => createDb('postgres://u:p@localhost:1/db', { statementTimeoutMs: bad })).toThrow(/whole number of milliseconds/);
    }
  });
});

// ---------------------------------------------------------------------------
// lib/i18n.ts: the preSerialization hook only touches { error: { message, fields } } bodies
// ---------------------------------------------------------------------------

describe('error localization (lib/i18n.ts)', () => {
  it('returns anything that is not an error body exactly as it was', () => {
    const pdf = Buffer.from('%PDF-1.4 ...');
    expect(localizeErrorPayload(pdf, 'es')).toBe(pdf);
    expect(localizeErrorPayload(null, 'es')).toBeNull();
    expect(localizeErrorPayload(undefined, 'es')).toBeUndefined();
    expect(localizeErrorPayload('Not found', 'es')).toBe('Not found');
    expect(localizeErrorPayload(['Not found'], 'es')).toEqual(['Not found']);
    expect(localizeErrorPayload({ error: 'Not found' }, 'es')).toEqual({ error: 'Not found' });
    expect(localizeErrorPayload({ error: { code: 'x' } }, 'es')).toEqual({ error: { code: 'x' } });
    expect(localizeErrorPayload({ error: { message: 42 } }, 'es')).toEqual({ error: { message: 42 } });
    expect(localizeErrorPayload({ error: null }, 'es')).toEqual({ error: null });
  });

  it('leaves `fields` alone unless it is a map of field → messages', () => {
    const list = { error: { code: 'validation_failed', message: 'Some fields are not valid', fields: ['Not found'] } };
    expect(localizeErrorPayload(list, 'es')).toEqual({
      error: { code: 'validation_failed', message: 'Algunos campos no son válidos', fields: ['Not found'] },
    });
    const text = { error: { message: 'Not found', fields: 'nope' } };
    expect(localizeErrorPayload(text, 'es')).toEqual({ error: { message: 'No lo encontramos', fields: 'nope' } });
    const mixed = { error: { message: 'Not found', fields: { email: 'Not found', phone: ['Not found', 7] } } };
    expect(localizeErrorPayload(mixed, 'es')).toEqual({
      error: { message: 'No lo encontramos', fields: { email: 'Not found', phone: ['No lo encontramos', 7] } },
    });
  });
});

// ---------------------------------------------------------------------------
// jobs/backup.ts: Supabase store retention when the listing has no updated_at
// ---------------------------------------------------------------------------

describe('backups on Supabase Storage', () => {
  it('reads the backup time from the key when the store reports no modification time', async () => {
    expect(dateFromBackupKey('backups/2026/12/01/ias-20261201T080000Z.dump.enc')).toEqual(new Date('2026-12-01T08:00:00Z'));
    expect(dateFromBackupKey('backups/2026/12/01/ias-20261201T080000Z.dump.enc.sha256')).toEqual(new Date('2026-12-01T08:00:00Z'));
    expect(dateFromBackupKey('backups/manual.dump.enc')).toBeNull();
    expect(dateFromBackupKey('backups/2026/13/01/ias-20261301T080000Z.dump.enc')).toBeNull();

    const entries: SupabaseStorageEntry[] = [
      { key: 'backups/2026/12/01/ias-20261201T080000Z.dump.enc', size: 10, updatedAt: null },
      { key: 'backups/2026/12/01/ias-20261201T080000Z.dump.enc.sha256', size: 60, updatedAt: null },
      { key: 'backups/2026/12/02/ias-20261202T080000Z.dump.enc', size: 12, updatedAt: new Date('2026-12-02T08:05:00Z') },
    ];
    const client = { list: async () => entries } as unknown as SupabaseStorageClient;
    const store = createSupabaseBackupStore({ url: 'https://abcdefghijklmnopqrst.supabase.co', serviceRoleKey: 'k', bucket: 'ias-backups', client });
    expect(await store.list('backups/')).toEqual([
      { key: 'backups/2026/12/01/ias-20261201T080000Z.dump.enc', size: 10, lastModified: new Date('2026-12-01T08:00:00Z') },
      { key: 'backups/2026/12/02/ias-20261202T080000Z.dump.enc', size: 12, lastModified: new Date('2026-12-02T08:05:00Z') },
    ]);
  });
});

// ---------------------------------------------------------------------------
// db/provision.ts: Management API transport
// ---------------------------------------------------------------------------

describe('Supabase Management API transport (db/provision.ts)', () => {
  it('drains the body of rate-limited responses before retrying, so connections go back to the pool', async () => {
    const responses: Response[] = [];
    let attempt = 0;
    const fetchImpl = async (): Promise<Response> => {
      attempt += 1;
      const res =
        attempt < 3
          ? new Response(JSON.stringify({ message: 'Too many requests' }), { status: 429, headers: { 'retry-after': '1' } })
          : new Response(JSON.stringify([{ ok: true }]), { status: 201 });
      responses.push(res);
      return res;
    };
    const transport = createSupabaseTransport({ projectRef: 'abcdefghijklmnopqrst', fetch: fetchImpl, sleep: async () => undefined });
    expect(await transport.batch('select 1')).toEqual([{ ok: true }]);
    expect(responses).toHaveLength(3);
    expect(responses.map((r) => r.bodyUsed)).toEqual([true, true, true]);
  });
});
