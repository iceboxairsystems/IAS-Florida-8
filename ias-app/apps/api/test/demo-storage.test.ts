/**
 * The hosted demo keeps its files in its own database (STORAGE_DRIVER=database): both of its
 * services read what either one stored, and nothing is lost when a free service sleeps.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_FILES_TABLE_SQL, createDatabaseStorage, createStorage } from '../src/lib/storage';
import { setupTestApp, testConfig, type TestContext } from './helpers';

let t: TestContext;
beforeAll(async () => {
  t = await setupTestApp();
  await t.db.execute(sql.raw(DEMO_FILES_TABLE_SQL));
});
afterAll(async () => {
  await t.db.execute(sql.raw('DROP TABLE IF EXISTS demo_files'));
  await t.close();
});

describe('database file storage (hosted demo)', () => {
  it('stores, replaces, reads and removes a file, byte for byte', async () => {
    const storage = createDatabaseStorage(t.db);
    const photo = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01, 0x02, 0xfe]);
    await storage.put('jobs/abc/photo-1.jpg', photo, 'image/jpeg');
    expect(Buffer.compare(await storage.get('jobs/abc/photo-1.jpg'), photo)).toBe(0);
    const replaced = Buffer.from('second version');
    await storage.put('jobs/abc/photo-1.jpg', replaced, 'image/jpeg');
    expect((await storage.get('jobs/abc/photo-1.jpg')).toString()).toBe('second version');
    expect(await storage.signedUrl('jobs/abc/photo-1.jpg')).toBeNull();
    await storage.remove('jobs/abc/photo-1.jpg');
    await expect(storage.get('jobs/abc/photo-1.jpg')).rejects.toMatchObject({ code: 'ENOENT' });
    // Removing a missing file is not an error.
    await storage.remove('jobs/abc/photo-1.jpg');
  });

  it('refuses unsafe keys like the other drivers', async () => {
    const storage = createDatabaseStorage(t.db);
    await expect(storage.put('../etc/passwd', Buffer.from('x'), 'text/plain')).rejects.toThrow(/Unsafe storage key/);
  });

  it('is what createStorage builds for STORAGE_DRIVER=database, and needs the database handle', async () => {
    const config = testConfig({ IAS_PREVIEW: 'true', DEMO_GATE_SECRET: 'gate-code-for-tests-2026', MFA_ENFORCED: 'false', STORAGE_DRIVER: 'database' });
    expect(() => createStorage(config)).toThrow(/needs the database handle/);
    const storage = createStorage(config, { db: t.db });
    await storage.put('signatures/s-1.png', Buffer.from('png'), 'image/png');
    expect((await createDatabaseStorage(t.db).get('signatures/s-1.png')).toString()).toBe('png');
  });
});
