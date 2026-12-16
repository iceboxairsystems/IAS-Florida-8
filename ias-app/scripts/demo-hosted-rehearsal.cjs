#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';
/**
 * Local rehearsal of the PRIVATE HOSTED DEMO path (render.yaml at the repository root,
 * docs/DEMO-RENDER.md), as close to Render as a laptop gets:
 *
 *   - the production bundles (API dist + both web app builds made with VITE_API_URL="" and
 *     VITE_PREVIEW=true), started through infra/demo-entrypoint.sh exactly like the image does
 *     (derived keys, preflight, migrations + demo seed, API + worker for the team service),
 *     with NODE_ENV=production, IAS_PREVIEW=true and a throw-away database on the local Postgres;
 *   - a tiny TLS terminator in front of each service (self-signed certificate made on the fly),
 *     so the browser talks to https://localhost:8443 (team) and https://localhost:8444 (client):
 *     Secure cookies, HTTPS-only production checks and the proxy headers are exercised;
 *   - four independent browser contexts (owner and dispatcher at desktop size, technician Mike
 *     and customer María on a 390x844 phone), each with its own client IP, passing the gate
 *     (wrong code first), signing in, reloading, signing out and back in while the others stay
 *     signed in, and one shared visit end to end: request → scheduled today for Mike → on my
 *     way / start → priced estimate sent → approved and signed by the customer → completed →
 *     one invoice → cash payment → the owner sees it paid. Then role visibility, the gate
 *     without its cookie, console errors and horizontal overflow on the phones.
 *
 * Secrets of the run (gate code, demo password, key seed) are random, live in memory and reach
 * the processes through the environment only; nothing is printed.
 *
 *   node scripts/demo-hosted-rehearsal.cjs [--no-build] [--keep] [--real-clock] [--headed]
 *
 *   --no-build     reuse the existing dist folders (default: build everything first)
 *   --keep         keep the database and the run folder for inspection
 *   --real-clock   do not shift the clock (default: the next Tuesday or Thursday, 9:30 AM Miami,
 *                  so "today" has room for the visit whatever the real time is)
 *   --headed       show the browser
 *   --hold         debugging: start both services, then keep them running (values in the run folder)
 *
 * Requires the local Postgres (`npm run db:start`), openssl and the Playwright Chromium of the
 * e2e suite. Prints PASS/FAIL lines and exits 1 on any failure. Logs: .local/demo-hosted-rehearsal/.
 */
const { execFileSync, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const pg = require('pg');
const { chromium, expect, request: playwrightRequest } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..');
const RUN_DIR = path.join(ROOT, '.local', 'demo-hosted-rehearsal');
const ADMIN_URL = process.env.DEMO_REHEARSAL_ADMIN_URL ?? 'postgres://ias:ias_dev_password@127.0.0.1:54329/ias';
const DB_NAME = process.env.DEMO_REHEARSAL_DB ?? 'ias_demo_rehearsal';
const PORTS = { teamApi: 4301, clientApi: 4302, teamHttps: 8443, clientHttps: 8444 };
const TEAM_URL = `https://localhost:${PORTS.teamHttps}`;
const CLIENT_URL = `https://localhost:${PORTS.clientHttps}`;
const TIME_ZONE = 'America/New_York';
const PHONE = { width: 390, height: 844 };
const CLOCK_SHIM = path.join(ROOT, 'e2e', 'support', 'clock.mjs');

const args = new Set(process.argv.slice(2));
const flags = { build: !args.has('--no-build'), keep: args.has('--keep'), realClock: args.has('--real-clock'), headed: args.has('--headed'), hold: args.has('--hold') };
if (fs.existsSync('/opt/pw-browsers')) process.env.PLAYWRIGHT_BROWSERS_PATH ??= '/opt/pw-browsers';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // this process talks to its own self-signed terminators

// Secrets of this run: random, in memory, through the environment only. Hex cannot spell any demo name.
const GATE_CODE = `gate-${crypto.randomBytes(8).toString('hex')}`;
const DEMO_PASSWORD = `pw-${crypto.randomBytes(10).toString('hex')}`;
const KEY_SEED = crypto.randomBytes(24).toString('base64url');

const STAFF = {
  owner: { email: 'owner@demo.iasflorida.com', name: 'Luis Herrera' },
  dispatcher: { email: 'dispatch@demo.iasflorida.com', name: 'Ana Morales' },
  mike: { email: 'mike@demo.iasflorida.com', name: 'Mike Johnson' },
  carlos: { email: 'carlos@demo.iasflorida.com', name: 'Carlos Ruiz' },
};
const MARIA = { phoneDigits: '3055550110', phone: '+13055550110', name: 'María Rodríguez', first: 'María' };
const REQUEST_TEXT = 'Rehearsal: the AC runs but the air is warm since this morning.';

// ---------------------------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------------------------
const results = [];
function report(status, name, detail) {
  results.push({ status, name, detail });
  const line = `${status.padEnd(4)} ${name}${detail ? ` — ${detail}` : ''}`;
  process.stdout.write(`${line}\n`);
}
/** Runs a check; a failure is recorded and, when `critical`, stops the flow (later steps depend on it). */
async function check(name, fn, { critical = false } = {}) {
  try {
    const detail = await fn();
    report('PASS', name, typeof detail === 'string' ? detail : '');
    return true;
  } catch (err) {
    report('FAIL', name, firstLine(err));
    if (critical) throw new CriticalFailure(name, err);
    return false;
  }
}
class CriticalFailure extends Error {
  constructor(name, cause) {
    super(`critical step failed: ${name}`);
    this.cause = cause;
  }
}
const firstLine = (err) => String(err && err.message ? err.message : err).split('\n').slice(0, 3).join(' | ').slice(0, 400);
const log = (message) => process.stdout.write(`[rehearsal] ${message}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------------------------
// Clock: the next Tuesday or Thursday, 9:30 AM in Miami (the demo technicians have a free
// afternoon on both days), so the dispatcher can book "today, 12–2 PM" whatever the real time.
// ---------------------------------------------------------------------------------------------
function zoneOffsetMs(instant, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}
function nextDemoMorning(real = new Date()) {
  const local = new Date(real.getTime() + zoneOffsetMs(real, TIME_ZONE));
  let daysAhead = 1;
  while (![2, 4].includes((local.getUTCDay() + daysAhead) % 7)) daysAhead += 1;
  const guess = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + daysAhead, 9, 30);
  return new Date(guess - zoneOffsetMs(new Date(guess), TIME_ZONE));
}
const clockOffset = flags.realClock ? 0 : nextDemoMorning().getTime() - Date.now();
const now = () => new Date(Date.now() + clockOffset);

// ---------------------------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------------------------
const databaseUrl = (() => {
  const url = new URL(ADMIN_URL);
  url.pathname = `/${DB_NAME}`;
  return url.toString();
})();

async function withAdmin(fn) {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  try {
    return await fn(admin);
  } finally {
    await admin.end();
  }
}

async function createDatabase() {
  await withAdmin(async (admin) => {
    await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${DB_NAME}`);
    if (clockOffset !== 0) await admin.query(`ALTER DATABASE ${DB_NAME} SET search_path TO public, demo_clock, pg_catalog`);
  });
  if (clockOffset !== 0) {
    // SQL defaults (now()) follow the shifted clock too, like e2e/global-setup.ts does.
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const shift = `interval '${Math.round(clockOffset)} milliseconds'`;
    await client.query('CREATE SCHEMA demo_clock');
    await client.query(`CREATE FUNCTION demo_clock.now() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT pg_catalog.now() + ${shift} $$`);
    await client.query(`CREATE FUNCTION demo_clock.clock_timestamp() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT pg_catalog.clock_timestamp() + ${shift} $$`);
    await client.end();
  }
}

async function dropDatabase() {
  await withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`));
}

let pool = null;
const db = {
  async rows(text, values = []) {
    pool ??= new pg.Pool({ connectionString: databaseUrl, max: 2 });
    return (await pool.query(text, values)).rows;
  },
  async one(text, values = []) {
    const rows = await db.rows(text, values);
    if (rows.length !== 1) throw new Error(`expected one row, got ${rows.length}: ${text}`);
    return rows[0];
  },
  async close() {
    await pool?.end();
    pool = null;
  },
};

/** The price-book items the technician quotes (the Housecall list when imported, else the starter list). */
async function picks() {
  const housecall = (await db.rows(`SELECT 1 FROM price_book_items WHERE code = 'S-0008' AND external_ref IS NOT NULL AND active`)).length === 1;
  const names = housecall
    ? { service: 'Run Capacitor Replacement (Dual)', part: 'Dual Run Capacitor 45/5 MFD 440V' }
    : { service: 'Dual run capacitor replacement (up to 45/5 µF)', part: 'Labor (per hour)' };
  for (const name of Object.values(names)) await db.one(`SELECT id FROM price_book_items WHERE active AND name = $1`, [name]);
  return names;
}

const money = (cents) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------------------------------------------------------------------------------------
// Processes: the two services through the real entrypoint, and the TLS terminators
// ---------------------------------------------------------------------------------------------
const children = [];
function startService(name, { app, apiPort, publicUrl, otherUrl, worker }) {
  const out = fs.openSync(path.join(RUN_DIR, `${name}.log`), 'a');
  // Nothing from this shell may leak production or demo settings into the rehearsal.
  const inherited = { ...process.env };
  for (const key of ['SEED_DEMO_PASSWORD', 'DEMO_MIGRATE_ONLY', 'STORAGE_LOCAL_DIR']) delete inherited[key];
  const env = {
    ...inherited,
    NODE_ENV: 'production',
    IAS_PREVIEW: 'true',
    DEMO_SERVE_APP: app,
    DEMO_RUN_WORKER: worker ? 'true' : 'false',
    DEMO_PUBLIC_URL: publicUrl,
    DEMO_OTHER_APP_URL: otherUrl,
    DATABASE_URL: databaseUrl,
    DEMO_KEY_SEED: KEY_SEED,
    DEMO_GATE_SECRET: GATE_CODE,
    // As in render.yaml: only the team service seeds (and needs the password); the customer service only migrates.
    ...(app === 'team' ? { SEED_DEMO_PASSWORD: DEMO_PASSWORD } : { DEMO_MIGRATE_ONLY: 'true' }),
    HOST: '127.0.0.1',
    PORT: String(apiPort),
    TRUST_PROXY: '1',
    COOKIE_SECURE: 'true',
    LOG_LEVEL: 'info',
    MFA_ENFORCED: 'false',
    DEMO_SIGN_IN_WITHOUT_CODE: 'true',
    SMS_PROVIDER: 'console',
    EMAIL_PROVIDER: 'console',
    PUSH_PROVIDER: 'off',
    // As in render.yaml: both services keep their files in the shared demo database.
    STORAGE_DRIVER: 'database',
    AUTH_RATE_LIMITS: 'staffLogin=200/60,staffMfa=200/60,staffForgotPassword=50/60,staffActionToken=50/60,portalRequestCode=200/60,portalRegister=100/60,portalVerifyCode=200/60,accountActions=50/60',
    AUTH_RESPONSE_FLOOR_MS: '50',
    DATABASE_POOL_MAX: '3',
    WORKER_POOL_MAX: '2',
    // The shifted clock for every node process the entrypoint starts (migrate, API, worker).
    ...(clockOffset !== 0 ? { NODE_OPTIONS: `--import ${CLOCK_SHIM}`, E2E_CLOCK_OFFSET_MS: String(clockOffset) } : {}),
  };
  // Nothing from this shell may leak production settings into the rehearsal.
  for (const key of ['APP_ENCRYPTION_KEY', 'APP_HMAC_KEY', 'CORS_ORIGINS', 'PUBLIC_API_URL', 'PUBLIC_TEAM_APP_URL', 'PUBLIC_CLIENT_APP_URL', 'RENDER_EXTERNAL_URL', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'BACKUP_ENCRYPTION_KEY', 'BACKUP_S3_BUCKET']) delete env[key];
  const child = spawn('bash', [path.join(ROOT, 'infra', 'demo-entrypoint.sh')], { cwd: ROOT, env, stdio: ['ignore', out, out], detached: true });
  fs.closeSync(out);
  children.push(child);
  child.on('exit', (code) => log(`${name} exited (${code})`));
  return child;
}

function makeCertificate() {
  const dir = path.join(RUN_DIR, 'tls');
  fs.mkdirSync(dir, { recursive: true });
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'],
    { stdio: 'pipe' },
  );
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

const proxies = [];
/**
 * A TLS terminator like Render's edge: forwards to the API on loopback with X-Forwarded-Proto
 * and X-Forwarded-For. A client that sends its own X-Forwarded-For is believed (each browser
 * context plays a different device/IP that way); Render would set the real address instead.
 */
function startProxy(tls, listenPort, targetPort) {
  const server = https.createServer(tls, (req, res) => {
    const headers = { ...req.headers };
    headers['x-forwarded-proto'] = 'https';
    headers['x-forwarded-for'] = typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'] : req.socket.remoteAddress;
    const upstream = http.request({ host: '127.0.0.1', port: targetPort, method: req.method, path: req.url, headers }, (up) => {
      res.writeHead(up.statusCode, up.headers);
      up.pipe(res);
    });
    upstream.on('error', (err) => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
      res.end(`upstream error: ${err.message}`);
    });
    req.pipe(upstream);
  });
  server.keepAliveTimeout = 1000;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenPort, '127.0.0.1', () => {
      proxies.push(server);
      resolve(server);
    });
  });
}

function fetchStatus(url) {
  return new Promise((resolve) => {
    https
      .get(url, { rejectUnauthorized: false }, (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
      })
      .on('error', (err) => resolve({ status: 0, body: err.message, headers: {} }));
  });
}

async function waitForHealth(url, label, timeoutMs = 180_000) {
  const started = Date.now();
  let last = '';
  while (Date.now() - started < timeoutMs) {
    const res = await fetchStatus(url);
    if (res.status === 200) return;
    last = `${res.status} ${res.body.slice(0, 120)}`;
    for (const child of children) if (child.exitCode !== null && child.exitCode !== 0) throw new Error(`${label}: a service exited with code ${child.exitCode}; see ${RUN_DIR}`);
    await sleep(500);
  }
  throw new Error(`${label} did not answer at ${url} (${last}); see ${RUN_DIR}`);
}

function stopProcesses() {
  for (const child of children) {
    try {
      if (child.pid) process.kill(-child.pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
  for (const server of proxies) server.close();
}

// ---------------------------------------------------------------------------------------------
// Browser people
// ---------------------------------------------------------------------------------------------
const IGNORED_CONSOLE = [/Failed to load resource/, /Download the React DevTools/];

async function newPerson(browser, name, { phone = false, ip }) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: 'en-US',
    timezoneId: TIME_ZONE,
    extraHTTPHeaders: { 'x-forwarded-for': ip },
    ...(phone ? { viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 900 } }),
  });
  // Only Date is shifted (to the demo morning the server uses too); timers, animation frames and Web
  // Animations keep the browser's real clock, as on a tester's phone. A full fake clock (clock.install)
  // left the apps' page-change animation half done, an artefact no real browser has.
  if (clockOffset !== 0) await context.clock.setFixedTime(now());
  const errors = [];
  context.on('page', (page) => {
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const text = message.text();
      if (IGNORED_CONSOLE.some((pattern) => pattern.test(text))) return;
      errors.push(`console: ${text}`);
    });
    page.on('response', (response) => {
      if (response.status() >= 500) errors.push(`HTTP ${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`);
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  return { name, context, page, errors, phone };
}

const gateTitle = (page) => page.getByRole('heading', { name: /^Private test/ });

/** Passes the gate on `url`: a wrong code first (generic error), then the right one. */
async function passGate(person, url) {
  const { page } = person;
  await page.goto(url);
  await expect(gateTitle(page)).toBeVisible();
  await expect(page).toHaveTitle('Private test · IAS Florida');
  await page.getByLabel(/Access code/).fill('not-the-right-code');
  await page.getByRole('button', { name: /Enter · Entrar/ }).click();
  await expect(page.getByRole('alert')).toContainText("That code didn't work");
  await expect(page.getByRole('alert')).toContainText('Ese código no funcionó');
  await page.getByLabel(/Access code/).fill(GATE_CODE);
  await page.getByRole('button', { name: /Enter · Entrar/ }).click();
  await expect(gateTitle(page)).toHaveCount(0);
  const landed = new URL(page.url());
  const wanted = new URL(url);
  if (landed.pathname !== wanted.pathname) throw new Error(`after the gate the browser is at ${landed.pathname}, expected ${wanted.pathname}`);
}

const teamNav = (page) => page.getByRole('navigation').first();

async function signInStaff(person, who, { expectShell = true } = {}) {
  const { page } = person;
  if (!page.url().includes('/sign-in')) await page.goto(`${TEAM_URL}/sign-in`);
  await page.getByLabel(/^(Email|Correo)\b/).fill(STAFF[who].email);
  await page.getByLabel(/^(Password|Contraseña)\b/).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: /^(Sign in|Entrar)$/ }).click();
  await expect(page).not.toHaveURL(/\/(sign-in|two-step)/, { timeout: 30_000 });
  if (expectShell) await expect(teamNav(page)).toBeVisible();
}

async function signOutStaff(person) {
  const { page } = person;
  await page.goto(`${TEAM_URL}/me`);
  await page.getByRole('button', { name: /^(Sign out|Cerrar sesión)$/ }).first().click();
  await expect(page).toHaveURL(/\/sign-in/, { timeout: 20_000 });
}

/** The customer app in demo mode: the phone alone signs in (the API hands the code back). */
async function signInCustomer(person) {
  const { page } = person;
  if (!page.url().includes('/sign-in')) await page.goto(`${CLIENT_URL}/sign-in`);
  await page.getByLabel(/^(Mobile phone|Teléfono celular)$/).fill(MARIA.phoneDigits);
  // The button is "Send my code" or, in demo mode, "Sign in" (both languages accepted).
  await page.getByRole('button', { name: /^(Send my code|Enviar mi código|Sign in|Entrar)$/ }).click();
  await expect(page.getByRole('navigation').first()).toBeVisible({ timeout: 30_000 });
}

async function signOutCustomer(person) {
  const { page } = person;
  await page.goto(`${CLIENT_URL}/account`);
  await page.getByRole('button', { name: /^(Sign out|Cerrar sesión)$/, exact: true }).click();
  await expect(page).toHaveURL(/\/(welcome|sign-in)/, { timeout: 20_000 });
}

async function drawSignature(page) {
  const canvas = page.locator('canvas').first();
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 30, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + 30 + i * 18, y + (i % 2 ? -25 : 25), { steps: 3 });
  await page.mouse.up();
}

async function noHorizontalOverflow(page, label) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  if (scrollWidth > innerWidth + 1) throw new Error(`${label}: page is ${scrollWidth}px wide in a ${innerWidth}px viewport`);
  return `${label}: ${scrollWidth}px in ${innerWidth}px`;
}

/** Collects the JSON bodies of API responses while `action` runs. */
async function apiBodies(page, action) {
  const bodies = [];
  const onResponse = async (response) => {
    if (!response.url().includes('/api/v1/')) return;
    try {
      bodies.push(await response.text());
    } catch {
      /* body gone */
    }
  };
  page.on('response', onResponse);
  await action();
  await page.waitForLoadState('networkidle');
  page.off('response', onResponse);
  return bodies.join('\n');
}

// ---------------------------------------------------------------------------------------------
// The rehearsal
// ---------------------------------------------------------------------------------------------
async function main() {
  fs.rmSync(RUN_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(RUN_DIR, 'files'), { recursive: true });
  log(`run folder ${RUN_DIR}`);
  if (clockOffset !== 0) log(`clock shifted to ${now().toISOString()} (${TIME_ZONE}: Tuesday or Thursday, 9:30 AM)`);

  if (flags.build) {
    log('building the API bundle and both web apps (VITE_API_URL="" VITE_PREVIEW=true)...');
    execFileSync('npm', ['run', 'build', '--workspaces', '--if-present'], {
      cwd: ROOT,
      env: { ...process.env, VITE_API_URL: '', VITE_PREVIEW: 'true' },
      stdio: ['ignore', fs.openSync(path.join(RUN_DIR, 'build.log'), 'a'), fs.openSync(path.join(RUN_DIR, 'build.log'), 'a')],
    });
  }
  for (const file of ['apps/api/dist/server.js', 'apps/api/dist/db/migrate.js', 'apps/api/dist/scripts/demo-preflight.js', 'apps/team/dist/index.html', 'apps/client/dist/index.html']) {
    if (!fs.existsSync(path.join(ROOT, file))) throw new Error(`missing build output ${file} (run without --no-build)`);
  }

  await createDatabase();
  log(`database ${DB_NAME} created on ${new URL(ADMIN_URL).host}`);
  const tls = makeCertificate();

  // Both services start together, like two Render services after "Apply": the migration lock makes them take turns.
  startService('team', { app: 'team', apiPort: PORTS.teamApi, publicUrl: TEAM_URL, otherUrl: CLIENT_URL, worker: true });
  startService('client', { app: 'client', apiPort: PORTS.clientApi, publicUrl: CLIENT_URL, otherUrl: TEAM_URL, worker: false });
  await startProxy(tls, PORTS.teamHttps, PORTS.teamApi);
  await startProxy(tls, PORTS.clientHttps, PORTS.clientApi);
  await check(
    'both services start through infra/demo-entrypoint.sh (derived keys, preflight, migrations, demo seed) behind HTTPS',
    async () => {
      await Promise.all([waitForHealth(`${TEAM_URL}/api/v1/health`, 'team service'), waitForHealth(`${CLIENT_URL}/api/v1/health`, 'client service')]);
      const teamLog = fs.readFileSync(path.join(RUN_DIR, 'team.log'), 'utf8');
      const clientLog = fs.readFileSync(path.join(RUN_DIR, 'client.log'), 'utf8');
      if (!/Demo configuration OK/.test(teamLog) || !/Demo configuration OK/.test(clientLog)) throw new Error('preflight line missing in a service log');
      // As in render.yaml: the team service seeds once; the customer service only applies the migrations.
      if (!/Demo data: created/.test(teamLog)) throw new Error('the team service did not create the demo data');
      if (!/Migrations applied/.test(clientLog) || /Demo data/.test(clientLog)) {
        throw new Error('the customer service should apply the migrations and never seed');
      }
      for (const secret of [GATE_CODE, DEMO_PASSWORD, KEY_SEED]) {
        if (teamLog.includes(secret) || clientLog.includes(secret)) throw new Error('a secret of the run appears in a service log');
      }
      return 'health 200 on both; demo seeded once; no secret in the logs';
    },
    { critical: true },
  );

  // --hold (debugging only): keep both services running for manual probes; the run's random test
  // values go to a file in the run folder (git-ignored), never to the console.
  if (flags.hold) {
    fs.writeFileSync(path.join(RUN_DIR, 'hold.json'), JSON.stringify({ TEAM_URL, CLIENT_URL, GATE_CODE, DEMO_PASSWORD }, null, 2), { mode: 0o600 });
    log('holding: services stay up until this process is stopped (Ctrl+C)');
    await new Promise(() => {});
  }

  await check('a page without the gate cookie answers the gate page (401 HTML); an API call answers 401 demo_gate_required (JSON)', async () => {
    const page = await fetchStatus(`${TEAM_URL}/today`);
    if (page.status !== 401 || !page.body.includes('Private test · IAS Florida')) throw new Error(`page: ${page.status}`);
    if (!/no-store/.test(page.headers['cache-control'] ?? '')) throw new Error('gate page is cacheable');
    const api = await fetchStatus(`${CLIENT_URL}/api/v1/portal/me`);
    if (api.status !== 401 || !api.body.includes('"demo_gate_required"')) throw new Error(`api: ${api.status} ${api.body.slice(0, 100)}`);
    const asset = await fetchStatus(`${TEAM_URL}/assets/anything.js`);
    if (asset.status !== 401) throw new Error(`asset without cookie: ${asset.status}`);
    const health = await fetchStatus(`${TEAM_URL}/health`);
    if (health.status !== 200) throw new Error(`liveness: ${health.status}`);
    const strict = await fetchStatus(`${TEAM_URL}/api/v1/health`);
    if (!/^\{"status":"ok"/.test(strict.body)) throw new Error(`health body: ${strict.body.slice(0, 60)}`);
    return 'gate on pages, assets and API; health open';
  });

  const browser = await chromium.launch({ headless: !flags.headed });
  const people = {};
  try {
    people.owner = await newPerson(browser, 'owner', { ip: '10.9.0.1' });
    people.dispatcher = await newPerson(browser, 'dispatcher', { ip: '10.9.0.2' });
    people.mike = await newPerson(browser, 'mike', { phone: true, ip: '10.9.0.3' });
    people.maria = await newPerson(browser, 'maria', { phone: true, ip: '10.9.0.4' });

    // ---- The gate, four times, in parallel (four devices in four places) ------------------------
    await check(
      'four contexts pass the gate at once (wrong code → generic error, right code → the requested page)',
      async () => {
        await Promise.all([
          passGate(people.owner, `${TEAM_URL}/sign-in`),
          passGate(people.dispatcher, `${TEAM_URL}/today`),
          passGate(people.mike, `${TEAM_URL}/field`),
          passGate(people.maria, `${CLIENT_URL}/sign-in`),
        ]);
        const cookies = await people.owner.context.cookies(TEAM_URL);
        const gate = cookies.find((c) => c.name === 'ias_demo_gate');
        if (!gate) throw new Error('no ias_demo_gate cookie');
        if (!gate.httpOnly || !gate.secure || gate.sameSite !== 'Lax' || gate.path !== '/') throw new Error(`cookie flags: ${JSON.stringify(gate)}`);
        const days = (gate.expires * 1000 - Date.now()) / 86_400_000;
        if (days < 6.5 || days > 7.5) throw new Error(`gate cookie lives ${days.toFixed(1)} days`);
        return 'ias_demo_gate HttpOnly Secure SameSite=Lax Path=/ 7 days';
      },
      { critical: true },
    );

    await check('the gate page fits a phone without horizontal scrolling', async () => {
      const probe = await browser.newContext({ ignoreHTTPSErrors: true, viewport: PHONE, isMobile: true, hasTouch: true, extraHTTPHeaders: { 'x-forwarded-for': '10.9.0.9' } });
      try {
        const page = await probe.newPage();
        await page.goto(`${CLIENT_URL}/`);
        await expect(gateTitle(page)).toBeVisible();
        return await noHorizontalOverflow(page, 'gate page');
      } finally {
        await probe.close();
      }
    });

    // ---- Sign in, reload, out and in again -------------------------------------------------------
    await check(
      'owner and dispatcher sign in (password alone: two-step off in the demo); a wrong password shows a visible error first',
      async () => {
        const { page } = people.owner;
        await page.getByLabel(/^(Email|Correo)\b/).fill(STAFF.owner.email);
        await page.getByLabel(/^(Password|Contraseña)\b/).fill('definitely-not-the-password');
        await page.getByRole('button', { name: /^(Sign in|Entrar)$/ }).click();
        await expect(page.getByText(/incorrect|incorrecto/i).first()).toBeVisible();
        await Promise.all([signInStaff(people.owner, 'owner'), signInStaff(people.dispatcher, 'dispatcher')]);
      },
      { critical: true },
    );
    await check(
      'technician Mike (phone) and customer María (phone) sign in',
      async () => {
        await Promise.all([signInStaff(people.mike, 'mike'), signInCustomer(people.maria)]);
        await people.mike.page.goto(`${TEAM_URL}/field`);
        await expect(people.mike.page.getByRole('heading', { name: /Good (morning|afternoon|evening), Mike/ })).toBeVisible();
        await expect(people.maria.page.getByRole('heading', { name: new RegExp(`Good (morning|afternoon|evening), ${MARIA.first}`) })).toBeVisible();
      },
      { critical: true },
    );
    await check('a reload keeps every session (same-origin Secure cookies)', async () => {
      for (const person of Object.values(people)) {
        await person.page.reload();
        await expect(person.page.getByRole('navigation').first()).toBeVisible();
        await expect(gateTitle(person.page)).toHaveCount(0);
      }
    });
    await check('the owner signs out and back in; the dispatcher, Mike and María stay signed in', async () => {
      await signOutStaff(people.owner);
      await expect(gateTitle(people.owner.page)).toHaveCount(0);
      await signInStaff(people.owner, 'owner');
      for (const person of [people.dispatcher, people.mike, people.maria]) {
        await person.page.reload();
        await expect(person.page.getByRole('navigation').first()).toBeVisible();
      }
    });
    await check('María leaves the demo (/__gate/logout), sees the gate, enters again and is still signed in', async () => {
      const { page } = people.maria;
      await page.goto(`${CLIENT_URL}/__gate/logout`);
      await expect(gateTitle(page)).toBeVisible();
      await page.getByLabel(/Access code/).fill(GATE_CODE);
      await page.getByRole('button', { name: /Enter · Entrar/ }).click();
      await expect(page.getByRole('navigation').first()).toBeVisible();
      await page.goto(`${CLIENT_URL}/`);
      await expect(page.getByRole('heading', { name: new RegExp(`Good (morning|afternoon|evening), ${MARIA.first}`) })).toBeVisible();
    });

    // ---- One shared visit --------------------------------------------------------------------------
    const visit = { jobId: '', jobNumber: '', estimateId: '', invoiceId: '', totalCents: 0 };
    await check(
      'María requests a repair visit from her phone',
      async () => {
        const { page } = people.maria;
        await page.goto(`${CLIENT_URL}/request`);
        await page.getByRole('radio', { name: /^Repair/ }).check({ force: true });
        await page.getByLabel(/What.s happening\?/).fill(REQUEST_TEXT);
        await page.getByRole('button', { name: 'Send request' }).click();
        await expect(page.getByRole('heading', { name: 'Request sent' })).toBeVisible();
        const row = await db.one(`SELECT sr.status FROM service_requests sr JOIN customers c ON c.id = sr.customer_id WHERE c.phone = $1 ORDER BY sr.created_at DESC LIMIT 1`, [MARIA.phone]);
        return `request stored (${row.status})`;
      },
      { critical: true },
    );
    await check(
      'the dispatcher schedules it today, 12–2 PM, for Mike',
      async () => {
        const { page } = people.dispatcher;
        await page.goto(`${TEAM_URL}/today`);
        const request = page.getByRole('link', { name: new RegExp(`${escapeRegExp(REQUEST_TEXT.slice(0, 24))}.*${escapeRegExp(MARIA.name)}`) });
        await expect(request).toBeVisible();
        await request.click();
        await expect(page).toHaveURL(/\/requests\/[0-9a-f-]{36}/);
        await page.getByRole('link', { name: 'Schedule as a job' }).first().click();
        await expect(page.getByText('From the customer’s request')).toBeVisible();
        await page.getByRole('radio', { name: /^12\s*[–-]\s*2 PM$/ }).check({ force: true });
        await page.getByRole('button', { name: STAFF.mike.name }).click();
        await page.getByRole('button', { name: 'Create job' }).click();
        const overlap = page.getByRole('dialog').filter({ hasText: 'Schedule overlap' });
        const created = page.getByText(/Job J-\d+ created/);
        await expect(overlap.or(created).first()).toBeVisible();
        let forced = '';
        if (await overlap.isVisible()) {
          await overlap.getByRole('button', { name: 'Schedule anyway' }).click();
          forced = ' (overlap accepted)';
        }
        await expect(created).toBeVisible();
        await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}/);
        visit.jobId = /\/jobs\/([0-9a-f-]{36})/.exec(page.url())[1];
        const job = await db.one(`SELECT number, status FROM jobs WHERE id = $1`, [visit.jobId]);
        visit.jobNumber = `J-${job.number}`;
        const assigned = await db.one(`SELECT s.email FROM job_assignments a JOIN staff_users s ON s.id = a.staff_user_id WHERE a.job_id = $1`, [visit.jobId]);
        if (assigned.email !== STAFF.mike.email) throw new Error(`assigned to ${assigned.email}`);
        if (job.status !== 'scheduled') throw new Error(`job status ${job.status}`);
        return `${visit.jobNumber} scheduled for Mike${forced}`;
      },
      { critical: true },
    );
    await check(
      'María sees the scheduled visit on her phone',
      async () => {
        const { page } = people.maria;
        await page.goto(`${CLIENT_URL}/visits`);
        await expect(page.getByText(REQUEST_TEXT).first()).toBeVisible();
        return await noHorizontalOverflow(page, 'visits');
      },
    );
    await check(
      "Mike opens the job, taps I'm on my way and Start (the customer text goes out through the worker)",
      async () => {
        const { page } = people.mike;
        await page.goto(`${TEAM_URL}/field/jobs/${visit.jobId}`);
        await expect(page.getByText(visit.jobNumber).first()).toBeVisible();
        await page.getByRole('button', { name: /I.m on my way/ }).click();
        await expect(page.getByText('On your way')).toBeVisible();
        await page.getByRole('button', { name: /Start job/ }).click();
        await expect(page.getByText('Job started')).toBeVisible();
        const status = (await db.one(`SELECT status FROM jobs WHERE id = $1`, [visit.jobId])).status;
        if (status !== 'in_progress') throw new Error(`job status ${status}`);
        // The "on my way" text leaves the outbox through the worker (console provider) within a minute.
        let sent = null;
        for (let i = 0; i < 60 && !sent; i++) {
          const rows = await db.rows(`SELECT status FROM notifications WHERE key = 'tech_en_route' AND related_entity_id = $1 AND channel = 'sms'`, [visit.jobId]);
          if (rows.some((r) => r.status === 'sent')) sent = 'sent';
          else await sleep(1000);
        }
        if (!sent) throw new Error('tech_en_route text was not sent by the worker within 60 s');
        return `job in progress; on-my-way text ${sent} (console provider)`;
      },
      { critical: true },
    );
    await check(
      'Mike builds a priced estimate (one option, two items from the price list) and sends it',
      async () => {
        const { page } = people.mike;
        const names = await picks();
        await page.getByRole('tab', { name: /Estimate/ }).click();
        await page.getByRole('button', { name: 'Build estimate' }).click();
        const sheet = page.getByRole('dialog');
        await sheet.getByLabel('Title').fill('Cooling repair');
        await sheet.getByRole('switch', { name: /Start with 3 options/ }).uncheck();
        await sheet.getByRole('button', { name: 'Create estimate' }).click();
        await expect(page).toHaveURL(/\/estimates\/[0-9a-f-]{36}/);
        visit.estimateId = /\/estimates\/([0-9a-f-]{36})/.exec(page.url())[1];
        const tabs = page.getByRole('tablist', { name: 'Options' }).getByRole('tab');
        await tabs.nth(0).click();
        await page.getByRole('button', { name: 'Add from price list' }).click();
        const book = page.getByRole('dialog');
        for (const item of [names.service, names.part]) {
          await book.getByRole('button', { name: new RegExp(`Add ${escapeRegExp(item)}$`) }).click();
          await expect(book.getByRole('status')).toContainText(item);
        }
        await book.getByRole('button', { name: /Close|Done/ }).first().click();
        await expect(tabs.nth(0)).toContainText('2 items');
        await page.getByRole('button', { name: 'Send', exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Send estimate' }).click();
        await expect(page.getByText('Estimate sent')).toBeVisible();
        const estimate = await db.one(`SELECT status, (SELECT count(*)::int FROM estimate_lines l JOIN estimate_options o ON o.id = l.option_id WHERE o.estimate_id = e.id AND l.unit_price_cents > 0) AS priced FROM estimates e WHERE id = $1`, [visit.estimateId]);
        if (estimate.status !== 'sent' || estimate.priced < 2) throw new Error(`estimate ${estimate.status}, ${estimate.priced} priced lines`);
        return `estimate sent with ${estimate.priced} priced lines`;
      },
      { critical: true },
    );
    await check(
      'María approves and signs the estimate on her phone',
      async () => {
        const { page } = people.maria;
        await page.goto(`${CLIENT_URL}/estimates/${visit.estimateId}`);
        await expect(page.getByRole('heading', { name: 'Cooling repair' })).toBeVisible();
        const option = page.getByRole('radio', { name: /^Option 1/ });
        if ((await option.count()) && !(await option.isChecked())) await page.locator('label', { has: option }).click({ position: { x: 40, y: 30 } });
        await page.getByRole('button', { name: 'Approve and sign' }).click();
        await expect(page).toHaveURL(/\/sign\?option=/);
        const nameField = page.getByLabel('Your full name');
        try {
          await expect(nameField).toBeVisible({ timeout: 15_000 });
        } catch (err) {
          await page.screenshot({ path: path.join(RUN_DIR, 'sign-step.png') }).catch(() => undefined);
          const dom = await page
            .evaluate(() => {
              const layers = [...document.querySelectorAll('div.min-w-0')].filter((el) => el.querySelector('h1'));
              return {
                path: location.pathname + location.search,
                headings: [...document.querySelectorAll('h1')].map((h) => h.textContent?.trim()),
                layers: layers.map((el) => ({ opacity: getComputedStyle(el).opacity, style: el.getAttribute('style'), h1: el.querySelector('h1')?.textContent?.trim() })),
              };
            })
            .catch((e) => ({ error: String(e) }));
          fs.writeFileSync(path.join(RUN_DIR, 'sign-step.json'), JSON.stringify(dom, null, 2));
          throw new Error(`sign screen did not show the name field (now at ${page.url()}; page errors: ${people.maria.errors.join(' | ') || 'none'}): ${err.message.split('\n')[0]}`);
        }
        await nameField.fill(MARIA.name);
        await drawSignature(page);
        await page.getByRole('button', { name: 'Sign and approve' }).click();
        await expect(page.getByText('Approved and sealed')).toBeVisible({ timeout: 30_000 });
        const sealed = await db.one(`SELECT status, snapshot_sha256 IS NOT NULL AS sealed, signed_via FROM estimates WHERE id = $1`, [visit.estimateId]);
        if (sealed.status !== 'approved' || !sealed.sealed) throw new Error(`estimate ${sealed.status}, sealed=${sealed.sealed}`);
        return `approved, sealed, signed via ${sealed.signed_via}`;
      },
      { critical: true },
    );
    await check(
      'Mike completes the job: exactly one invoice is created',
      async () => {
        const { page } = people.mike;
        await page.goto(`${TEAM_URL}/field/jobs/${visit.jobId}`);
        await page.getByRole('button', { name: 'Complete job' }).click();
        const complete = page.getByRole('dialog');
        await complete.getByLabel(/Work summary/).fill('Replaced the dual run capacitor. System cooling normally.');
        await complete.getByRole('button', { name: /^(Complete the job|Complete & create invoice|Terminar el trabajo)$/ }).click();
        await expect(page.getByText('Job completed')).toBeVisible();
        const invoices = await db.rows(`SELECT id, status, total_cents FROM invoices WHERE job_id = $1`, [visit.jobId]);
        if (invoices.length !== 1) throw new Error(`${invoices.length} invoices for the job`);
        visit.invoiceId = invoices[0].id;
        visit.totalCents = Number(invoices[0].total_cents);
        if (!(visit.totalCents > 0)) throw new Error(`invoice total ${visit.totalCents}`);
        return `invoice ${invoices[0].status}, ${money(visit.totalCents)}`;
      },
      { critical: true },
    );
    await check(
      'Mike records a cash payment for the full balance',
      async () => {
        const { page } = people.mike;
        await page.getByRole('button', { name: 'Collect payment' }).click();
        const collect = page.getByRole('dialog');
        await collect.getByRole('radio', { name: 'Cash' }).or(collect.getByRole('button', { name: 'Cash' })).first().click();
        await expect(collect.getByLabel('Cash received')).toHaveValue((visit.totalCents / 100).toFixed(2));
        await collect.getByRole('button', { name: `Record ${money(visit.totalCents)} cash` }).click();
        await expect(page.getByText('Cash payment recorded')).toBeVisible();
        await collect.getByRole('button', { name: /Done|Close/ }).first().click();
        await expect(page.getByText('Paid in full').first()).toBeVisible();
        const status = (await db.one(`SELECT status FROM invoices WHERE id = $1`, [visit.invoiceId])).status;
        if (status !== 'paid') throw new Error(`invoice ${status}`);
        return `invoice paid (${money(visit.totalCents)} cash)`;
      },
      { critical: true },
    );
    await check('the owner sees the paid invoice and the reports', async () => {
      const { page } = people.owner;
      await page.goto(`${TEAM_URL}/invoices/${visit.invoiceId}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByText(/Paid/).first()).toBeVisible();
      await expect(page.getByText(MARIA.name).first()).toBeVisible();
      await expect(page.getByText(money(visit.totalCents)).first()).toBeVisible();
      await page.goto(`${TEAM_URL}/reports`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByRole('heading', { name: "You don't have access to this page" })).toHaveCount(0);
    });
    await check('María sees the finished visit and the paid bill on her phone', async () => {
      const { page } = people.maria;
      await page.goto(`${CLIENT_URL}/invoices/${visit.invoiceId}`);
      await expect(page.getByText(/Paid/).first()).toBeVisible();
      await expect(page.getByRole('link', { name: /^Pay / })).toHaveCount(0);
      await page.goto(`${CLIENT_URL}/visits/${visit.jobId}`);
      await expect(page.getByRole('heading', { name: 'What we did' })).toBeVisible();
      return await noHorizontalOverflow(page, 'visit detail');
    });

    // ---- Who sees what -----------------------------------------------------------------------------
    await check('the dispatcher sees no costs and no Reports, Team or Settings', async () => {
      const { page } = people.dispatcher;
      const data = await apiBodies(page, async () => {
        await page.goto(`${TEAM_URL}/invoices/${visit.invoiceId}`);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      });
      await expect(page.getByRole('columnheader', { name: 'Cost' })).toHaveCount(0);
      if (/"(unitCostCents|costCents|marginCents)":\s*\d/.test(data)) throw new Error('cost fields reached the dispatcher');
      for (const route of ['/reports', '/team', '/settings']) {
        await page.goto(`${TEAM_URL}${route}`);
        await expect(page.getByRole('heading', { name: "You don't have access to this page" })).toBeVisible();
      }
      const api = await page.request.get(`${TEAM_URL}/api/v1/team/reports/summary`, { headers: { 'X-Requested-With': 'ias-app' } });
      if (api.status() !== 403) throw new Error(`reports summary answered ${api.status()} to the dispatcher`);
    });
    await check("Mike is blocked from the office pages and from another technician's job", async () => {
      const { page } = people.mike;
      await page.goto(`${TEAM_URL}/jobs/${visit.jobId}`);
      await expect(page.getByRole('heading', { name: "You don't have access to this page" })).toBeVisible();
      const other = await db.one(
        `SELECT j.id FROM jobs j JOIN job_assignments a ON a.job_id = j.id JOIN staff_users s ON s.id = a.staff_user_id
          WHERE s.email = $1 AND NOT EXISTS (SELECT 1 FROM job_assignments b JOIN staff_users m ON m.id = b.staff_user_id WHERE b.job_id = j.id AND m.email = $2)
          ORDER BY j.created_at LIMIT 1`,
        [STAFF.carlos.email, STAFF.mike.email],
      );
      const data = await apiBodies(page, async () => {
        await page.goto(`${TEAM_URL}/field/jobs/${other.id}`);
        await expect(page.getByRole('heading', { name: 'Job not found' })).toBeVisible();
      });
      const customer = await db.one(`SELECT c.display_name FROM jobs j JOIN customers c ON c.id = j.customer_id WHERE j.id = $1`, [other.id]);
      if (data.includes(customer.display_name)) throw new Error("another technician's customer reached Mike's browser");
      return await noHorizontalOverflow(page, 'job not found');
    });
    await check("María gets a not-found on another customer's estimate", async () => {
      const { page } = people.maria;
      const other = await db.one(
        `SELECT e.id, e.title FROM estimates e JOIN customers c ON c.id = e.customer_id WHERE c.phone <> $1 AND e.status IN ('sent', 'approved') ORDER BY e.created_at LIMIT 1`,
        [MARIA.phone],
      );
      const data = await apiBodies(page, async () => {
        await page.goto(`${CLIENT_URL}/estimates/${other.id}`);
        await expect(page.getByText(/We couldn.t find this|No encontramos esto/)).toBeVisible();
      });
      await expect(page.getByText(other.title)).toHaveCount(0);
      if (data.includes(other.title)) throw new Error("another customer's estimate reached María's browser");
      const api = await page.request.get(`${CLIENT_URL}/api/v1/portal/estimates/${other.id}`, { headers: { 'X-Requested-With': 'ias-app' } });
      if (api.status() !== 404) throw new Error(`portal estimate answered ${api.status()}`);
    });
    await check('signed out: the apps show sign-in, and without the gate cookie nothing but the gate', async () => {
      await signOutCustomer(people.maria);
      await expect(people.maria.page.getByRole('navigation')).toHaveCount(0);
      const me = await people.maria.page.request.get(`${CLIENT_URL}/api/v1/portal/me`, { headers: { 'X-Requested-With': 'ias-app' } });
      if (me.status() !== 401) throw new Error(`portal/me after sign-out: ${me.status()}`);
      if ((await me.json()).error.code !== 'unauthorized') throw new Error('expected a plain unauthorized behind the gate');
      const bare = await playwrightRequest.newContext({ ignoreHTTPSErrors: true, extraHTTPHeaders: { 'x-forwarded-for': '10.9.0.8' } });
      try {
        const api = await bare.get(`${TEAM_URL}/api/v1/team/jobs`, { headers: { 'X-Requested-With': 'ias-app' } });
        if (api.status() !== 401 || (await api.json()).error.code !== 'demo_gate_required') throw new Error(`API without the gate cookie: ${api.status()}`);
        const page = await bare.get(`${TEAM_URL}/jobs/${visit.jobId}`);
        if (page.status() !== 401 || !(await page.text()).includes('Private test · IAS Florida')) throw new Error(`page without the gate cookie: ${page.status()}`);
        const file = await bare.get(`${TEAM_URL}/api/v1/files/abc.def`);
        if (file.status() !== 401) throw new Error(`file link without the gate cookie: ${file.status()}`);
      } finally {
        await bare.dispose();
      }
      await signInCustomer(people.maria);
    });

    // ---- Phones and errors -------------------------------------------------------------------------
    await check('no horizontal overflow on the phone screens of the visit', async () => {
      const notes = [];
      await people.mike.page.goto(`${TEAM_URL}/field`);
      await expect(people.mike.page.getByRole('heading', { name: /Good (morning|afternoon|evening), Mike/ })).toBeVisible();
      notes.push(await noHorizontalOverflow(people.mike.page, 'my day'));
      await people.mike.page.goto(`${TEAM_URL}/field/jobs/${visit.jobId}`);
      await expect(people.mike.page.getByText(visit.jobNumber).first()).toBeVisible();
      notes.push(await noHorizontalOverflow(people.mike.page, 'job'));
      await people.maria.page.goto(`${CLIENT_URL}/`);
      await expect(people.maria.page.getByRole('navigation').first()).toBeVisible();
      notes.push(await noHorizontalOverflow(people.maria.page, 'home'));
      await people.maria.page.goto(`${CLIENT_URL}/estimates/${visit.estimateId}`);
      await expect(people.maria.page.getByText('Approved and sealed')).toBeVisible();
      notes.push(await noHorizontalOverflow(people.maria.page, 'estimate'));
      return notes.join('; ');
    });
    await check('the test-version strip shows on both apps and covers nothing on a phone', async () => {
      await expect(people.owner.page.getByRole('note').filter({ hasText: /Test version/ }).first()).toBeVisible();
      const { page } = people.maria;
      await page.goto(`${CLIENT_URL}/`);
      const strip = page.getByRole('note').filter({ hasText: /Test version/ }).first();
      await expect(strip).toBeVisible();
      const stripBox = await strip.boundingBox();
      const headerBox = await page.locator('header').first().boundingBox();
      if (!stripBox || !headerBox) throw new Error('strip or header not found');
      if (stripBox.y + stripBox.height > headerBox.y + 1) throw new Error(`the strip overlaps the header (strip ends at ${stripBox.y + stripBox.height}, header starts at ${headerBox.y})`);
      return 'above the header, in the page flow';
    });
    for (const person of Object.values(people)) {
      await check(`no console errors, uncaught exceptions or 5xx responses in ${person.name}'s browser`, async () => {
        if (person.errors.length) throw new Error(person.errors.slice(0, 5).join(' || '));
      });
    }
    await check('no 5xx and no secret in the service logs', async () => {
      const logs = fs.readFileSync(path.join(RUN_DIR, 'team.log'), 'utf8') + fs.readFileSync(path.join(RUN_DIR, 'client.log'), 'utf8');
      const fiveHundreds = logs.split('\n').filter((line) => /"statusCode":5\d\d/.test(line));
      if (fiveHundreds.length) throw new Error(`${fiveHundreds.length} server errors, first: ${fiveHundreds[0].slice(0, 200)}`);
      for (const secret of [GATE_CODE, DEMO_PASSWORD, KEY_SEED]) if (logs.includes(secret)) throw new Error('a secret of the run appears in a service log');
    });
  } catch (err) {
    if (!(err instanceof CriticalFailure)) report('FAIL', 'unexpected error', firstLine(err));
  } finally {
    for (const person of Object.values(people)) {
      try {
        await person.page.screenshot({ path: path.join(RUN_DIR, `final-${person.name}.png`), fullPage: false });
      } catch {
        /* page gone */
      }
    }
    await browser.close().catch(() => undefined);
  }
}

async function teardown() {
  await db.close().catch(() => undefined);
  stopProcesses();
  await sleep(1500);
  if (!flags.keep) await dropDatabase().catch((err) => log(`could not drop ${DB_NAME}: ${err.message}`));
  else log(`kept database ${DB_NAME} and ${RUN_DIR}`);
}

process.on('SIGINT', () => {
  stopProcesses();
  process.exit(130);
});

main()
  .catch((err) => report('FAIL', 'rehearsal aborted', firstLine(err)))
  .then(teardown)
  .then(() => {
    const failed = results.filter((r) => r.status === 'FAIL');
    process.stdout.write(`\n${results.length - failed.length} passed, ${failed.length} failed${failed.length ? ` — logs and screenshots in ${RUN_DIR}` : ''}\n`);
    process.exit(failed.length ? 1 : 0);
  });
