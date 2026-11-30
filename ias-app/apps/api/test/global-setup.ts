/**
 * Creates a throw-away database for this test run (so several test runs can
 * happen at the same time), pushes the current schema and the integrity
 * guards, and drops it at the end.
 * Requires the local Postgres: `npm run db:start` from the repo root.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import type { TestProject } from 'vitest/node';

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://ias:ias_dev_password@127.0.0.1:54329/ias';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

export default async function setup(project: TestProject) {
  const name = `ias_test_${Date.now()}_${randomBytes(3).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();

  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  const databaseUrl = url.toString();

  const apiRoot = path.resolve(import.meta.dirname, '..');
  execFileSync(path.resolve(apiRoot, '../../node_modules/.bin/drizzle-kit'), ['push', '--force'], {
    cwd: apiRoot,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  await client.query('SET client_min_messages = warning');
  await client.query(readFileSync(path.join(apiRoot, 'src/db/sql/guards.sql'), 'utf8'));
  await client.end();

  project.provide('databaseUrl', databaseUrl);

  return async () => {
    const drop = new pg.Client({ connectionString: ADMIN_URL });
    await drop.connect();
    await drop.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await drop.end();
  };
}
