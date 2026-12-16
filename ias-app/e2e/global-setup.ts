/**
 * Builds a fresh world for the e2e run:
 *   1. shifts the clock to the next Saturday, 9:30 AM in Miami (after-hours pricing, no quiet hours);
 *   2. recreates the `ias_e2e` database (schema push + integrity guards + demo seed);
 *   3. starts its own API (port 4100), a fast outbox sender writing messages to a log file,
 *      and both apps with Vite (client 5273, team 5274) proxying /api to that API.
 * The shared development database "ias" and the dev API on port 4000 are never touched.
 * Returns the teardown that stops the servers (the database is kept for inspection).
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { chromium } from '@playwright/test';
import {
  ADMIN_DATABASE_URL,
  API_LOG,
  API_ROOT,
  API_URL,
  APP_ROOT,
  CLIENT_URL,
  DATABASE_NAME,
  DATABASE_URL,
  E2E_ROOT,
  MESSAGE_LOG,
  PIDS_FILE,
  PORTS,
  RUN_DIR,
  STORAGE_DIR,
  TEAM_URL,
  TIME_ZONE,
} from './support/env';

const CLOCK = path.join(E2E_ROOT, 'support/clock.mjs');
const BIN = path.join(APP_ROOT, 'node_modules/.bin');

/** Offset of `timeZone` from UTC at `instant`, in ms (e.g. -5 h for Miami in winter). */
function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The next Saturday (at least one day ahead) at 09:30 Miami time. */
export function nextSaturdayMorning(real: Date = new Date()): Date {
  const local = new Date(real.getTime() + zoneOffsetMs(real, TIME_ZONE));
  const daysAhead = (6 - local.getUTCDay() + 7) % 7 || 7;
  const guess = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + daysAhead, 9, 30);
  return new Date(guess - zoneOffsetMs(new Date(guess), TIME_ZONE));
}

async function waitFor(url: string, label: string, timeoutMs = 90_000): Promise<void> {
  const started = Date.now();
  let lastError = '';
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = (err as Error).message;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`${label} did not start at ${url} (${lastError}). See ${RUN_DIR}`);
}

function killFromPidsFile(): void {
  if (!existsSync(PIDS_FILE)) return;
  try {
    const pids = JSON.parse(readFileSync(PIDS_FILE, 'utf8')) as number[];
    for (const pid of pids) {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        /* already gone */
      }
    }
  } catch {
    /* unreadable: ignore */
  }
  rmSync(PIDS_FILE, { force: true });
}

/**
 * Drops and creates the e2e database. The database clock is shifted like the
 * processes' clocks: `now()` and `clock_timestamp()` resolve to e2e_clock's
 * versions (search_path puts that schema before pg_catalog), so column
 * defaults and SQL time checks agree with the API's `new Date()`.
 */
async function recreateDatabase(offsetMs: number): Promise<void> {
  const admin = new pg.Client({ connectionString: ADMIN_DATABASE_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${DATABASE_NAME} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${DATABASE_NAME}`);
  await admin.query(`ALTER DATABASE ${DATABASE_NAME} SET search_path TO public, e2e_clock, pg_catalog`);
  await admin.end();

  const shift = `interval '${Math.round(offsetMs)} milliseconds'`;
  const clock = new pg.Client({ connectionString: DATABASE_URL });
  await clock.connect();
  await clock.query(`CREATE SCHEMA e2e_clock`);
  await clock.query(`CREATE FUNCTION e2e_clock.now() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT pg_catalog.now() + ${shift} $$`);
  await clock.query(
    `CREATE FUNCTION e2e_clock.clock_timestamp() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT pg_catalog.clock_timestamp() + ${shift} $$`,
  );
  await clock.end();

  execFileSync(path.join(BIN, 'drizzle-kit'), ['push', '--force'], {
    cwd: API_ROOT,
    env: { ...process.env, DATABASE_URL },
    stdio: 'pipe',
  });
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  await client.query('SET client_min_messages = warning');
  await client.query(readFileSync(path.join(API_ROOT, 'src/db/sql/guards.sql'), 'utf8'));
  await client.end();
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  killFromPidsFile();
  rmSync(RUN_DIR, { recursive: true, force: true });
  mkdirSync(STORAGE_DIR, { recursive: true });
  writeFileSync(MESSAGE_LOG, '');

  const fakeNow = nextSaturdayMorning();
  const offset = fakeNow.getTime() - Date.now();
  process.env.E2E_CLOCK_OFFSET_MS = String(offset);

  await recreateDatabase(offset);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'development',
    LOG_LEVEL: 'info',
    HOST: '127.0.0.1',
    PORT: String(PORTS.api),
    DATABASE_URL,
    APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    APP_HMAC_KEY: randomBytes(32).toString('base64'),
    CORS_ORIGINS: [CLIENT_URL, TEAM_URL, `http://localhost:${PORTS.client}`, `http://localhost:${PORTS.team}`].join(','),
    PUBLIC_CLIENT_APP_URL: CLIENT_URL,
    PUBLIC_TEAM_APP_URL: TEAM_URL,
    // No PUBLIC_API_URL: the browsers reach this API through each app's own origin (the Vite proxy), so
    // file links must stay relative; an absolute one would point at another origin and the apps' CSP
    // (img-src) would block every photo. Set it only where the API is reached at that address directly.
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_DIR: STORAGE_DIR,
    SMS_PROVIDER: 'console',
    EMAIL_PROVIDER: 'console',
    PUSH_PROVIDER: 'console',
    // Many sign-ins from one IP in a few minutes: raise the per-IP limits (per-account limits stay).
    AUTH_RATE_LIMITS: 'staffLogin=500/900,staffMfa=500/900,portalRequestCode=500/900,portalRegister=500/3600,portalVerifyCode=500/900',
    AUTH_RESPONSE_FLOOR_MS: '50',
    E2E_CLOCK_OFFSET_MS: String(offset),
    STRIPE_SECRET_KEY: '',
    STRIPE_WEBHOOK_SECRET: '',
    STRIPE_PUBLISHABLE_KEY: '',
    BOOTSTRAP_OWNER_EMAIL: '',
  };

  // Demo data relative to the shifted "today"; staff use English by default (the Spanish pass switches).
  execFileSync(process.execPath, ['--import', CLOCK, '--import', 'tsx', 'src/db/seed-cli.ts'], {
    cwd: API_ROOT,
    env: { ...env, SEED_DEMO: 'true' },
    stdio: 'pipe',
  });
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  await db.query(`UPDATE staff_users SET language = 'en'`);
  await db.end();

  const children: ChildProcess[] = [];
  const start = (name: string, command: string, args: string[], cwd: string, extraEnv: NodeJS.ProcessEnv = {}) => {
    const out = openSync(path.join(RUN_DIR, `${name}.log`), 'a');
    const child = spawn(command, args, { cwd, env: { ...env, ...extraEnv }, stdio: ['ignore', out, out], detached: true });
    closeSync(out);
    children.push(child);
    return child;
  };

  start('api', process.execPath, ['--import', CLOCK, '--import', 'tsx', 'src/server.ts'], API_ROOT);
  start('outbox', process.execPath, ['--import', CLOCK, '--import', 'tsx', path.join(E2E_ROOT, 'support/outbox-runner.ts')], APP_ROOT);
  // Each app's own Vite config, without hot reload (see vite.e2e.config.ts), proxying /api to this run's API.
  const vite = (app: 'client' | 'team', port: number) =>
    start(app, path.join(BIN, 'vite'), ['--config', path.join(E2E_ROOT, 'vite.e2e.config.ts'), '--port', String(port), '--strictPort', '--host', '127.0.0.1'], path.join(APP_ROOT, 'apps', app), {
      IAS_E2E_APP: app,
      IAS_API_PROXY: API_URL,
      VITE_API_URL: '',
    });
  vite('client', PORTS.client);
  vite('team', PORTS.team);
  writeFileSync(PIDS_FILE, JSON.stringify(children.map((c) => c.pid).filter(Boolean)));

  const teardown = async () => {
    for (const child of children) {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGTERM');
      } catch {
        /* already stopped */
      }
    }
    rmSync(PIDS_FILE, { force: true });
  };

  try {
    await Promise.all([
      waitFor(`${API_URL}/health`, 'API'),
      waitFor(CLIENT_URL, 'Client app'),
      waitFor(TEAM_URL, 'Team app'),
    ]);
    // Let Vite discover and pre-bundle every dependency now, so no page reloads in the middle of a test.
    const browser = await chromium.launch();
    try {
      for (const url of [CLIENT_URL, TEAM_URL]) {
        const page = await browser.newPage();
        await page.goto(url, { waitUntil: 'networkidle', timeout: 120_000 });
        await page.close();
      }
    } finally {
      await browser.close();
    }
  } catch (err) {
    await teardown();
    throw err;
  }
  process.stdout.write(`[e2e] clock: ${fakeNow.toISOString()} (Saturday 9:30 AM, ${TIME_ZONE}); logs in ${RUN_DIR}; API log ${API_LOG}\n`);
  return teardown;
}
