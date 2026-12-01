/**
 * Test helpers shared by every module's tests.
 *
 *   const t = await setupTestApp();          // in beforeAll
 *   await t.reset();                         // in beforeEach: empties every table
 *   const owner = await t.staff('owner');    // signed-in staff member
 *   await t.app.inject({ method: 'GET', url: '/api/v1/team/...', headers: owner.headers });
 *   await t.close();                         // in afterAll
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { inject } from 'vitest';
import type { CustomerType, StaffRole } from '@ias/shared';
import { buildApp } from '../src/app';
import { loadConfig, type AppConfig } from '../src/config';
import { createDb, type Database } from '../src/db/client';
import { customers, portalUsers, properties, sessions, staffUsers } from '../src/db/schema';
import { randomToken, sha256Hex } from '../src/lib/crypto';

export interface TestActor {
  id: string;
  token: string;
  /** Bearer auth headers for app.inject. */
  headers: Record<string, string>;
}

export interface TestContext {
  app: FastifyInstance;
  db: Database;
  config: AppConfig;
  reset(): Promise<void>;
  staff(role: StaffRole, overrides?: Partial<typeof staffUsers.$inferInsert>): Promise<TestActor & { email: string }>;
  customer(overrides?: Partial<typeof customers.$inferInsert>): Promise<{ id: string; propertyId: string }>;
  portalUser(customerId: string | null, overrides?: Partial<typeof portalUsers.$inferInsert>): Promise<TestActor>;
  close(): Promise<void>;
}

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: inject('databaseUrl'),
    APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    APP_HMAC_KEY: randomBytes(32).toString('base64'),
    STORAGE_LOCAL_DIR: mkdtempSync(path.join(tmpdir(), 'ias-test-uploads-')),
    CORS_ORIGINS: 'http://localhost:5173,http://localhost:5174',
    // pg_dump/pg_restore matching the test server's version (CI installs them here).
    ...(process.env.PG_BIN_DIR ? { PG_BIN_DIR: process.env.PG_BIN_DIR } : {}),
    ...overrides,
  });
}

export async function setupTestApp(configOverrides: Record<string, string> = {}): Promise<TestContext> {
  const config = testConfig(configOverrides);
  const handle = createDb(config.DATABASE_URL, { max: 5 });
  const app = await buildApp({ config, db: handle.db, logger: false });
  await app.ready();
  const db = handle.db;

  const sessionFor = async (subjectType: 'staff' | 'portal', subjectId: string) => {
    const token = randomToken();
    await db.insert(sessions).values({
      tokenHash: sha256Hex(token),
      subjectType,
      subjectId,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    return token;
  };

  let counter = 0;
  return {
    app,
    db,
    config,
    async reset() {
      const rows = await db.execute<{ tablename: string }>(
        sql`select tablename from pg_tables where schemaname = 'public'`,
      );
      const names = rows.rows.map((r) => `"${r.tablename}"`).join(', ');
      if (names) await db.execute(sql.raw(`TRUNCATE ${names} RESTART IDENTITY CASCADE`));
    },
    async staff(role, overrides = {}) {
      counter += 1;
      const email = overrides.email ?? `${role}${counter}@test.iasflorida.com`;
      const [row] = await db
        .insert(staffUsers)
        .values({ name: `Test ${role} ${counter}`, role, email, ...overrides })
        .returning();
      const token = await sessionFor('staff', row!.id);
      return { id: row!.id, email, token, headers: { authorization: `Bearer ${token}` } };
    },
    async customer(overrides = {}) {
      counter += 1;
      const type: CustomerType = overrides.type ?? 'residential';
      const [c] = await db
        .insert(customers)
        .values({
          type,
          displayName: `Customer ${counter}`,
          phone: `+1305555${String(1000 + counter).slice(-4)}`,
          email: `customer${counter}@example.com`,
          ...overrides,
        })
        .returning();
      const [p] = await db
        .insert(properties)
        .values({ customerId: c!.id, line1: `${counter} Ocean Dr`, city: 'Miami', zip: '33139' })
        .returning();
      return { id: c!.id, propertyId: p!.id };
    },
    async portalUser(customerId, overrides = {}) {
      counter += 1;
      const [u] = await db
        .insert(portalUsers)
        .values({
          customerId,
          status: customerId ? 'active' : 'pending',
          name: `Portal ${counter}`,
          phone: `+1786555${String(1000 + counter).slice(-4)}`,
          ...overrides,
        })
        .returning();
      const token = await sessionFor('portal', u!.id);
      return { id: u!.id, token, headers: { authorization: `Bearer ${token}` } };
    },
    async close() {
      await app.close();
      await handle.close();
    },
  };
}
