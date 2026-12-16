#!/usr/bin/env node
/**
 * Demo rehearsal: four people, four roles, one shared visit, at the same time.
 *
 * Drives a RUNNING local demo (`npm run local`, see docs/LOCAL.md §6-7) with four
 * independent browser contexts at once and prints PASS / FAIL lines:
 *
 *   owner (desktop 1280x800)      dispatcher (desktop 1280x800)
 *   technician Mike (phone 390x844, touch)   customer María (305) 555-0110 (phone)
 *
 *   A. sessions: each role signs in, reloads, signs out and back in; signing one
 *      out never signs the others out.
 *   B. one shared visit end to end: request → schedule for today with Mike →
 *      on my way → start → estimate from the price list → customer signs in her
 *      app → complete → exactly one invoice → cash → customer sees it paid →
 *      owner sees it in Invoices and the money on Today / Reports.
 *   C. who sees what: technician vs office pages and other technicians' jobs,
 *      dispatcher vs costs, customer vs another customer's estimate, visitor vs
 *      protected URLs.
 *   D. phones: no horizontal overflow on the screens visited; console / page
 *      errors per context; one offline → online retry.
 *
 * Usage (from ias-app, with `npm run local` running in another window):
 *   PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers node scripts/demo-rehearsal.cjs
 *   npm run demo:check
 *
 * Environment: TEAM_URL (default http://localhost:5174), CLIENT_URL (default
 * http://127.0.0.1:5173), DEMO_PASSWORD (default: the local demo's documented
 * test password), OUT_DIR (default .local/demo-rehearsal; screenshots and
 * results.json go to a timestamped folder inside it), HEADED=1 to watch.
 *
 * Every record it creates is prefixed "[Rehearsal]"; it tolerates records left
 * by earlier runs, so it can be run again on the same data. Exit code 1 when any
 * check FAILs. It never changes prices, taxes or settings.
 */
'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- a plain Node script, run without a build step */

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const ROOT = path.resolve(__dirname, '..');
const TEAM_URL = (process.env.TEAM_URL || 'http://localhost:5174').replace(/\/$/, '');
const CLIENT_URL = (process.env.CLIENT_URL || 'http://127.0.0.1:5173').replace(/\/$/, '');
const OUT_DIR = path.resolve(ROOT, process.env.OUT_DIR || '.local/demo-rehearsal');
const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const RUN_DIR = path.join(OUT_DIR, RUN_ID);
const HEADED = process.env.HEADED === '1';

// The local demo's documented test password (docs/LOCAL.md §6); a hosted demo passes its own via DEMO_PASSWORD.
const PASSWORD = process.env.DEMO_PASSWORD || 'IAS-Demo-Pass-2026';
const STAFF = {
  owner: { email: 'owner@demo.iasflorida.com', name: 'Luis Herrera' },
  dispatcher: { email: 'dispatch@demo.iasflorida.com', name: 'Ana Morales' },
  mike: { email: 'mike@demo.iasflorida.com', name: 'Mike Johnson' },
  carlos: { email: 'carlos@demo.iasflorida.com', name: 'Carlos Ruiz' },
};
const CUSTOMER = { phoneDigits: '3055550110', name: 'María Rodríguez', first: 'María' };
const TIME_ZONE = 'America/New_York';

/** The customer sign-in button: "Send my code" today, "Sign in" once the demo mode renames it (both languages). */
const CUSTOMER_SIGN_IN_BUTTON = /^(Send my code|Enviar mi código|Sign in|Entrar)$/;

/** Everything this run creates carries this tag, so runs can be told apart and re-run. */
const TAG = `[Rehearsal] ${RUN_ID}`;
const REQUEST_TEXT = `${TAG} The AC runs but the air is warm since this morning.`;
const ESTIMATE_TITLE = `${TAG} Cooling repair`;
const WORK_SUMMARY = `${TAG} Replaced the dual run capacitor. System cooling normally.`;

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const SHORT = 10_000;
const LONG = 30_000;

/** Console noise that isn't an app error (judged like e2e/support/actors.ts). */
const IGNORED_CONSOLE = [/Failed to load resource/, /\[vite\]/, /Download the React DevTools/];
/** The dev server's own HMR socket, not the app: counted separately, not as an app error. */
const TOOLING_CONSOLE = [/WebSocket connection to .* failed/, /\[hmr\]/i];
/** Stripe isn't configured in the demo: card payment endpoints answer 503 on purpose. */
const EXPECTED_SERVER_ERRORS = [/\/(payment-intent|setup-intent)$/];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const results = [];
const logLines = [];
let shotCounter = 0;

function log(text) {
  const line = `${new Date().toISOString().slice(11, 19)} ${text}`;
  logLines.push(line);
  process.stdout.write(`${line}\n`);
}

function money(cents) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Wall-clock parts in the business time zone. */
function zonedNow() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), minute: Number(parts.minute) };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Waits until `fn` returns truthy (explicit polling, no fixed sleeps). */
async function poll(fn, { timeout = SHORT, interval = 250, message = 'condition' } = {}) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (err) {
      last = err;
    }
    await sleep(interval);
  }
  const extra = last instanceof Error ? ` (last error: ${last.message.split('\n')[0]})` : '';
  throw new Error(`Timed out after ${timeout} ms waiting for ${message}${extra}`);
}

async function visible(locator, timeout = SHORT) {
  await locator.first().waitFor({ state: 'visible', timeout });
  return locator.first();
}

/** Resolves once the locator matches nothing (or nothing visible). */
async function gone(locator, timeout = SHORT) {
  await locator.first().waitFor({ state: 'hidden', timeout });
}

async function countIs(locator, expected, timeout = SHORT) {
  await poll(async () => (await locator.count()) === expected, { timeout, message: `${expected} element(s) for ${String(locator)}` });
}

async function shot(actor, label) {
  shotCounter += 1;
  const file = `${String(shotCounter).padStart(2, '0')}-${actor.name}-${label}.png`.replace(/[^a-zA-Z0-9._-]/g, '_');
  const full = path.join(RUN_DIR, file);
  try {
    await actor.page.screenshot({ path: full, fullPage: false });
    return path.relative(ROOT, full);
  } catch (err) {
    return `(screenshot failed: ${err.message.split('\n')[0]})`;
  }
}

/**
 * Runs one check. A thrown error makes it FAIL (with a screenshot of each actor in
 * `shots`); the returned string becomes the detail of a PASS.
 */
async function check(id, title, fn, { shots = [] } = {}) {
  const started = Date.now();
  const entry = { id, title, status: 'PASS', detail: '', screenshots: [], ms: 0 };
  log(`▶ ${id} ${title}`);
  try {
    const detail = await fn(entry);
    if (detail) entry.detail = String(detail);
  } catch (err) {
    entry.status = 'FAIL';
    entry.detail = String(err && err.message ? err.message : err)
      .split('\n')
      .filter((line) => line.trim() && !/^\s+at /.test(line))
      .slice(0, 6)
      .join(' | ');
    for (const actor of shots) entry.screenshots.push(await shot(actor, `${id}-FAIL`));
  }
  entry.ms = Date.now() - started;
  results.push(entry);
  log(`  ${entry.status} ${id} ${title}${entry.detail ? ` — ${entry.detail}` : ''}${entry.screenshots.length ? ` [${entry.screenshots.join(', ')}]` : ''}`);
  return entry.status === 'PASS';
}

function skip(id, title, reason) {
  results.push({ id, title, status: 'SKIP', detail: reason, screenshots: [], ms: 0 });
  log(`  SKIP ${id} ${title} — ${reason}`);
}

// ---------------------------------------------------------------------------
// Actors: one browser context each, with error collection
// ---------------------------------------------------------------------------

function watchPage(actor, page) {
  page.on('pageerror', (error) => actor.errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (IGNORED_CONSOLE.some((re) => re.test(text))) return;
    if (TOOLING_CONSOLE.some((re) => re.test(text))) {
      actor.noise.push(`console: ${text}`);
      return;
    }
    actor.errors.push(`console: ${text} @ ${page.url()}`);
  });
  page.on('response', (response) => {
    if (response.status() < 500) return;
    let pathname = response.url();
    try {
      pathname = new URL(response.url()).pathname;
    } catch {
      /* keep the raw url */
    }
    if (EXPECTED_SERVER_ERRORS.some((re) => re.test(pathname))) return;
    actor.errors.push(`HTTP ${response.status()} ${response.request().method()} ${pathname}`);
  });
}

async function newActor(browser, name, { phone = false, staff = true } = {}) {
  const context = await browser.newContext({
    locale: 'en-US',
    timezoneId: TIME_ZONE,
    viewport: phone ? PHONE : DESKTOP,
    ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
  });
  context.setDefaultTimeout(15_000);
  context.setDefaultNavigationTimeout(LONG);
  const actor = { name, context, page: null, phone, staff, errors: [], noise: [], overflow: [], base: staff ? TEAM_URL : CLIENT_URL };
  context.on('page', (page) => watchPage(actor, page));
  actor.page = await context.newPage();
  return actor;
}

/** Records the horizontal overflow of the current screen (phones only). */
async function measure(actor, label) {
  if (!actor.phone) return;
  try {
    const delta = await actor.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    actor.overflow.push({ label, url: actor.page.url().replace(actor.base, ''), delta });
  } catch (err) {
    actor.overflow.push({ label, url: actor.page.url(), delta: null, error: err.message.split('\n')[0] });
  }
}

/** The API through the actor's own session cookie (the apps proxy /api to the API). */
async function api(actor, method, route, { query, data } = {}) {
  const url = new URL(`${actor.base}/api/v1${route}`);
  for (const [key, value] of Object.entries(query || {})) if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  const response = await actor.page.request.fetch(url.toString(), {
    method,
    headers: { 'X-Requested-With': 'ias-app', Origin: actor.base, Accept: 'application/json', ...(data ? { 'Content-Type': 'application/json' } : {}) },
    ...(data ? { data } : {}),
  });
  const text = await response.text();
  if (!response.ok()) throw new Error(`${method} ${route} → HTTP ${response.status()} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

// ---------------------------------------------------------------------------
// Sign in / sign out
// ---------------------------------------------------------------------------

async function staffSignIn(actor, who) {
  const page = actor.page;
  await page.goto(`${TEAM_URL}/sign-in`);
  await page.getByLabel(/^Email\b/).fill(STAFF[who].email);
  await page.getByLabel(/^Password\b/).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const shell = page.getByRole('navigation').first();
  const twoStep = page.getByRole('heading', { name: /two-step verification|Enter your code/i });
  const alert = page.getByRole('alert');
  await poll(async () => (await shell.isVisible()) || (await twoStep.isVisible()) || (await alert.isVisible()), { timeout: LONG, message: 'the team app after sign-in' });
  if (await twoStep.isVisible()) throw new Error(`Two-step verification was asked for ${STAFF[who].email}: the demo is meant to sign in with the password alone (MFA_ENFORCED=false)`);
  if (!(await shell.isVisible())) throw new Error(`Sign-in failed for ${STAFF[who].email}: ${(await alert.first().innerText()).slice(0, 120)}`);
  if (/\/(sign-in|two-step)/.test(page.url())) throw new Error(`Still on ${page.url()} after signing in`);
  await measure(actor, 'after-sign-in');
}

async function staffIsSignedIn(actor) {
  const page = actor.page;
  await page.reload();
  const shell = page.getByRole('navigation').first();
  const signIn = page.getByRole('heading', { name: 'Sign in', exact: true });
  await poll(async () => (await shell.isVisible()) || (await signIn.isVisible()) || /\/sign-in/.test(page.url()), { timeout: LONG, message: 'the team app after reload' });
  return (await shell.isVisible()) && !/\/sign-in/.test(page.url());
}

async function staffSignOut(actor) {
  const page = actor.page;
  await page.goto(`${TEAM_URL}/me`);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.waitForURL(/\/sign-in/, { timeout: LONG });
}

async function customerSignIn(actor) {
  const page = actor.page;
  await page.goto(`${CLIENT_URL}/sign-in`);
  await page.getByLabel(/^(Mobile phone|Teléfono celular)$/).fill(CUSTOMER.phoneDigits);
  await page.getByRole('button', { name: CUSTOMER_SIGN_IN_BUTTON }).click();
  // The demo API hands the code back and the app verifies it by itself, so the code step can flash by:
  // only the signed-in shell, or an error that stays, ends the wait.
  const shell = page.getByRole('navigation').first();
  const code = page.getByLabel(/^(6-digit code|Código de 6 dígitos)$/);
  const alert = page.getByRole('alert');
  let outcome = await poll(async () => ((await shell.isVisible()) ? 'in' : (await alert.isVisible()) ? 'alert' : null), { timeout: LONG, message: 'the customer app after sign-in' }).catch(() => 'timeout');
  if (outcome === 'alert') outcome = await poll(async () => ((await shell.isVisible()) ? 'in' : null), { timeout: 3_000, message: 'the shell after an alert' }).catch(() => 'alert');
  if (outcome === 'in') {
    await measure(actor, 'after-sign-in');
    return;
  }
  const alertText = outcome === 'alert' ? (await alert.first().innerText().catch(() => '')).trim().slice(0, 160) : '';
  if (await code.isVisible().catch(() => false)) {
    throw new Error(`The customer app stayed on the 6-digit code step${alertText ? ` (${alertText})` : ''}: the demo is meant to sign customers in with the phone alone (DEMO_SIGN_IN_WITHOUT_CODE=true)`);
  }
  throw new Error(`Customer sign-in did not reach the home screen (${alertText || `still on ${page.url()}`})`);
}

async function customerIsSignedIn(actor) {
  const page = actor.page;
  await page.reload();
  const shell = page.getByRole('navigation').first();
  const out = page.getByRole('link', { name: /^(Sign in|Entrar)$/ }).or(page.getByRole('button', { name: CUSTOMER_SIGN_IN_BUTTON }));
  await poll(async () => (await shell.isVisible()) || (await out.first().isVisible()), { timeout: LONG, message: 'the customer app after reload' });
  return (await shell.isVisible()) && !/\/(welcome|sign-in)/.test(page.url());
}

async function customerSignOut(actor) {
  const page = actor.page;
  await page.goto(`${CLIENT_URL}/account`);
  await page.getByRole('button', { name: /^(Sign out|Cerrar sesión)$/ }).click();
  await page.waitForURL(/\/(welcome|sign-in)/, { timeout: LONG });
}

// ---------------------------------------------------------------------------
// Flow helpers
// ---------------------------------------------------------------------------

/** Draws a squiggle on the signature canvas (a finger on the phone). */
async function drawSignature(page) {
  const canvas = page.locator('canvas').first();
  await visible(canvas);
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Signature canvas has no size');
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 30, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + 30 + i * 18, y + (i % 2 ? -25 : 25), { steps: 3 });
  await page.mouse.up();
}

/** Arrival window presets of the team app, as regexes over the chip label ("2–4 PM", "10 AM – 12 PM"...). */
const WINDOWS = [
  { start: 8, end: 10, re: /^8\D+10\b/ },
  { start: 10, end: 12, re: /^10\D+12\b/ },
  { start: 12, end: 14, re: /^12\D+2\b/ },
  { start: 14, end: 16, re: /^2\D+4\b/ },
  { start: 16, end: 18, re: /^4\D+6\b/ },
];

/** The first preset still ahead today (Miami time); the last one when the day is over. */
function pickWindow() {
  const { hour } = zonedNow();
  return WINDOWS.find((w) => w.start > hour) || WINDOWS[WINDOWS.length - 1];
}

/** Texts of the visible role=alert / role=status elements on the page. */
async function liveMessages(page) {
  const texts = [];
  for (const role of ['alert', 'status']) {
    const items = page.getByRole(role);
    const n = await items.count();
    for (let i = 0; i < n; i++) {
      const item = items.nth(i);
      if (!(await item.isVisible().catch(() => false))) continue;
      const text = (await item.innerText().catch(() => '')).trim();
      if (text) texts.push(`${role}: ${text}`);
    }
  }
  return texts;
}

// ---------------------------------------------------------------------------
// The rehearsal
// ---------------------------------------------------------------------------

async function main() {
  fs.mkdirSync(RUN_DIR, { recursive: true });
  log(`Demo rehearsal ${RUN_ID}`);
  log(`IAS Team ${TEAM_URL} · IAS Florida ${CLIENT_URL} · output ${path.relative(ROOT, RUN_DIR)}`);

  // Both apps and the API must answer before anything else.
  for (const [label, url] of [
    ['IAS Team', `${TEAM_URL}/`],
    ['IAS Florida', `${CLIENT_URL}/`],
    ['API', `${TEAM_URL}/api/v1/health`],
  ]) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      log(`FAIL preflight: ${label} did not answer at ${url} (${err.message}). Start the demo first: npm run local`);
      process.exitCode = 1;
      return;
    }
  }

  const browser = await chromium.launch({ headless: !HEADED });
  const owner = await newActor(browser, 'owner');
  const dispatcher = await newActor(browser, 'dispatcher');
  const mike = await newActor(browser, 'mike', { phone: true });
  const maria = await newActor(browser, 'maria', { phone: true, staff: false });
  const actors = [owner, dispatcher, mike, maria];

  try {
    // Warm-up: let Vite pre-bundle before the timed flow (a throwaway context, like the e2e setup does).
    const warm = await browser.newContext();
    for (const url of [`${CLIENT_URL}/welcome`, `${CLIENT_URL}/sign-in`, `${TEAM_URL}/sign-in`]) {
      const page = await warm.newPage();
      await page.goto(url, { waitUntil: 'networkidle', timeout: 120_000 }).catch(() => undefined);
      await page.close();
    }
    await warm.close();

    // ------------------------------------------------------------------ A. sessions
    const signIn = (actor) => (actor === maria ? customerSignIn(actor) : staffSignIn(actor, actor.name));
    const isSignedIn = (actor) => (actor === maria ? customerIsSignedIn(actor) : staffIsSignedIn(actor));
    const signOut = (actor) => (actor === maria ? customerSignOut(actor) : staffSignOut(actor));

    const a1 = await check(
      'A1',
      'The four roles sign in at the same time (owner, dispatcher, Mike on a phone, María on a phone)',
      async () => {
        const settled = await Promise.allSettled(actors.map((actor) => signIn(actor)));
        const failed = settled.map((r, i) => (r.status === 'rejected' ? `${actors[i].name}: ${r.reason.message.split('\n')[0]}` : null)).filter(Boolean);
        if (failed.length) throw new Error(failed.join(' | '));
        for (const actor of actors) await shot(actor, 'signed-in');
        return `owner → ${owner.page.url().replace(TEAM_URL, '')}, dispatcher → ${dispatcher.page.url().replace(TEAM_URL, '')}, Mike → ${mike.page.url().replace(TEAM_URL, '')}, María → ${maria.page.url().replace(CLIENT_URL, '') || '/'}`;
      },
      { shots: actors },
    );
    if (!a1) {
      log('Sign-in failed for at least one role: the rest of the rehearsal needs all four sessions.');
      return;
    }

    await check('A2', 'Each page reloads and is still signed in', async () => {
      const states = await Promise.all(actors.map((actor) => isSignedIn(actor)));
      const lost = actors.filter((_, i) => !states[i]).map((a) => a.name);
      if (lost.length) throw new Error(`Signed out after a reload: ${lost.join(', ')}`);
      for (const actor of [mike, maria]) await measure(actor, 'after-reload');
    }, { shots: actors });

    for (const actor of actors) {
      await check(`A3-${actor.name}`, `${actor.name} signs out and back in; the other three stay signed in`, async () => {
        await signOut(actor);
        const others = actors.filter((a) => a !== actor);
        const states = await Promise.all(others.map((other) => isSignedIn(other)));
        const lost = others.filter((_, i) => !states[i]).map((a) => a.name);
        if (lost.length) throw new Error(`Signing out ${actor.name} also signed out: ${lost.join(', ')}`);
        await signIn(actor);
        if (!(await isSignedIn(actor))) throw new Error(`${actor.name} could not sign in again`);
        return `others still in: ${others.map((a) => a.name).join(', ')}`;
      }, { shots: actors });
    }

    // ------------------------------------------------------------------ B. one shared visit
    const flow = { jobId: null, jobNumber: null, estimateId: null, estimateTotalCents: null, invoice: null, itemName: null };
    let blockedBy = null;
    const step = async (id, title, fn, options) => {
      if (blockedBy) {
        skip(id, title, `blocked by ${blockedBy}`);
        return false;
      }
      const ok = await check(id, title, fn, options);
      if (!ok) blockedBy = id;
      return ok;
    };

    // D3 lives here: the customer's request is the action tried offline first.
    const retry = { offlineMessages: [], outcome: '', manualRetry: false };
    await step('B1', 'María requests a visit from her app (Repair, preferred time "Weekday afternoons"), after one offline attempt', async () => {
      const page = maria.page;
      await page.goto(`${CLIENT_URL}/request`);
      await visible(page.getByRole('heading', { name: 'Request a visit' }), LONG);
      await measure(maria, 'request-form');
      const repair = page.getByRole('radio', { name: /^Repair/ });
      if (!(await repair.isChecked())) await repair.check({ force: true });
      await page.getByLabel(/What.s happening\?/).fill(REQUEST_TEXT);
      const slot = page.getByRole('button', { name: 'Weekday afternoons', exact: true });
      await slot.click();
      await poll(async () => (await slot.getAttribute('aria-pressed')) === 'true', { message: 'the time slot to be selected' });
      const send = page.getByRole('button', { name: /^(Send request|Sending…)$/ });
      const sent = page.getByRole('heading', { name: 'Request sent' });

      // Offline: what does she see?
      await maria.context.setOffline(true);
      await send.click();
      let seen = [];
      try {
        seen = await poll(async () => {
          const texts = await liveMessages(page);
          return texts.length ? texts : null;
        }, { timeout: 6_000, message: 'a visible message while offline' });
      } catch {
        seen = [];
      }
      retry.offlineMessages = seen;
      const buttonText = (await send.count()) ? (await send.first().innerText()).trim() : '(button gone)';
      await shot(maria, 'B1-offline');
      await maria.context.setOffline(false);

      // Online again: does the request go through (a paused mutation resuming, or a manual retry)?
      const exists = async () => {
        try {
          const list = await api(maria, 'GET', '/portal/requests', { query: { limit: 50 } });
          const items = Array.isArray(list) ? list : list.items || list.requests || [];
          return items.some((r) => String(r.description || '').includes(TAG));
        } catch {
          return false;
        }
      };
      let done = false;
      try {
        await poll(async () => (await sent.isVisible()) || (await exists()), { timeout: 15_000, message: 'the request to arrive after reconnecting' });
        done = true;
      } catch {
        done = false;
      }
      if (!done) {
        // Still on the form (error shown) or the form reset: send again by hand.
        retry.manualRetry = true;
        if (!(await page.getByLabel(/What.s happening\?/).isVisible().catch(() => false))) await page.goto(`${CLIENT_URL}/request`);
        const field = page.getByLabel(/What.s happening\?/);
        await visible(field, LONG);
        if (!(await field.inputValue()).includes(TAG)) await field.fill(REQUEST_TEXT);
        const slotAgain = page.getByRole('button', { name: 'Weekday afternoons', exact: true });
        if ((await slotAgain.getAttribute('aria-pressed')) !== 'true') await slotAgain.click();
        await page.getByRole('button', { name: 'Send request', exact: true }).click();
        await visible(sent, LONG);
      }
      if (await sent.isVisible()) retry.outcome = retry.manualRetry ? 'succeeded after sending again by hand' : 'succeeded on its own after reconnecting';
      else retry.outcome = 'request created after reconnecting (confirmation screen not shown)';
      await measure(maria, 'request-sent');
      await shot(maria, 'B1-request-sent');
      return `offline: ${seen.length ? seen.join(' / ') : `no message (button: "${buttonText}")`} → online: ${retry.outcome}`;
    }, { shots: [maria] });

    await step('B2', 'The dispatcher sees the request under Requests and schedules it for today with Mike', async () => {
      const page = dispatcher.page;
      await page.goto(`${TEAM_URL}/requests`);
      const item = page.getByRole('button').filter({ hasText: CUSTOMER.name }).filter({ hasText: RUN_ID });
      await visible(item, LONG);
      await item.first().click();
      const convert = page.getByRole('link', { name: 'Schedule as a job' });
      await visible(convert, LONG);
      await shot(dispatcher, 'B2-request');
      await convert.first().click();
      await page.waitForURL(/\/jobs\/new\?request=/, { timeout: LONG });
      await visible(page.getByText(/From the customer.s request/), LONG);
      await visible(page.getByText(RUN_ID).first(), LONG);
      // Today, a window still ahead, Mike.
      await page.getByRole('button', { name: 'Today', exact: true }).click();
      const win = pickWindow();
      await page.getByRole('radio', { name: win.re }).check({ force: true });
      const mikeChip = page.getByRole('button', { name: /^Mike Johnson/ });
      await mikeChip.click();
      await poll(async () => (await mikeChip.getAttribute('aria-pressed')) === 'true', { message: 'Mike to be selected' });
      await shot(dispatcher, 'B2-new-job');
      await page.getByRole('button', { name: 'Create job', exact: true }).click();
      const overlap = page.getByRole('alertdialog');
      await poll(async () => /\/jobs\/[0-9a-f-]{36}/.test(page.url()) || (await overlap.isVisible()), { timeout: LONG, message: 'the job to be created (or an overlap question)' });
      let forced = false;
      if (await overlap.isVisible()) {
        forced = true;
        await overlap.getByRole('button', { name: 'Schedule anyway' }).click();
        await page.waitForURL(/\/jobs\/[0-9a-f-]{36}/, { timeout: LONG });
      }
      flow.jobId = /\/jobs\/([0-9a-f-]{36})/.exec(page.url())[1];
      const job = await api(dispatcher, 'GET', `/team/jobs/${flow.jobId}`);
      const dto = job.job || job;
      flow.jobNumber = dto.displayNumber || `J-${dto.number}`;
      if (!dto.technicians || !dto.technicians.some((t) => t.name === STAFF.mike.name)) throw new Error(`Job ${flow.jobNumber} is not assigned to Mike: ${JSON.stringify(dto.technicians)}`);
      if (dto.status !== 'scheduled') throw new Error(`Job ${flow.jobNumber} status is ${dto.status}, expected scheduled`);
      await visible(page.getByText(flow.jobNumber).first(), LONG);
      await shot(dispatcher, 'B2-job-created');
      return `${flow.jobNumber} today ${win.start}:00–${win.end}:00 (Miami) with Mike${forced ? ' (overlap confirmed with "Schedule anyway")' : ''}`;
    }, { shots: [dispatcher] });

    await step('B3', 'Mike sees the visit in My day and opens it', async () => {
      const page = mike.page;
      await page.goto(`${TEAM_URL}/field`);
      await visible(page.getByRole('heading', { name: /Good (morning|afternoon|evening), Mike/ }), LONG);
      await measure(mike, 'my-day');
      const link = page.locator(`a[href*="${flow.jobId}"]`);
      await visible(link, LONG);
      await shot(mike, 'B3-my-day');
      await link.first().click();
      await page.waitForURL(new RegExp(`/field/jobs/${flow.jobId}`), { timeout: LONG });
      await visible(page.getByText(flow.jobNumber).first(), LONG);
      await measure(mike, 'job');
      await shot(mike, 'B3-job');
    }, { shots: [mike] });

    await step('B4', 'Mike taps "I\'m on my way", then "Start job"', async () => {
      const page = mike.page;
      await page.getByRole('button', { name: /on my way/i }).click();
      await visible(page.getByText('On your way'), LONG);
      await page.getByRole('button', { name: /^Start job/ }).click();
      await visible(page.getByText('Job started'), LONG);
      const job = await api(mike, 'GET', `/team/jobs/${flow.jobId}`);
      const dto = job.job || job;
      if (dto.status !== 'in_progress') throw new Error(`Job status is ${dto.status}, expected in_progress`);
      await shot(mike, 'B4-started');
    }, { shots: [mike] });

    await step('B5', 'Mike builds an estimate from the price list (a priced item, not "quote on site") and sends it', async () => {
      const page = mike.page;
      await page.getByRole('tab', { name: /Estimate/ }).click();
      await page.getByRole('button', { name: 'Build estimate' }).click();
      const create = page.getByRole('dialog');
      await create.getByLabel('Title').fill(ESTIMATE_TITLE);
      const tiers = create.getByRole('switch', { name: /Start with 3 options/ });
      if ((await tiers.getAttribute('aria-checked')) === 'true') await tiers.click();
      await poll(async () => (await tiers.getAttribute('aria-checked')) === 'false', { message: 'the 3-options switch to be off' });
      await create.getByRole('button', { name: 'Create estimate' }).click();
      await page.waitForURL(/\/estimates\/[0-9a-f-]{36}/, { timeout: LONG });
      flow.estimateId = /\/estimates\/([0-9a-f-]{36})/.exec(page.url())[1];
      await measure(mike, 'estimate-builder');

      await page.getByRole('button', { name: 'Add from price list' }).click();
      const book = page.getByRole('dialog');
      await visible(book.getByRole('button', { name: /Add .+$/ }), LONG);
      // A priced repair when the Housecall Pro list is loaded, else the first item with a list price.
      const preferred = book.getByRole('button', { name: /Add Run Capacitor Replacement \(Dual\)$/ });
      let target = (await preferred.count()) ? preferred.first() : null;
      if (!target) {
        const candidates = book.getByRole('button', { name: /Add .+$/ });
        const n = await candidates.count();
        for (let i = 0; i < n && !target; i++) {
          const text = (await candidates.nth(i).innerText()).trim();
          if (!/quote on site/i.test(text) && /\$\d/.test(text)) target = candidates.nth(i);
        }
      }
      if (!target) throw new Error('No priced item found in the price list sheet');
      const label = (await target.innerText()).replace(/\s+/g, ' ').trim();
      const match = /Add (.+)$/.exec(label);
      flow.itemName = match ? match[1].trim() : label;
      if (/quote on site/i.test(label)) throw new Error(`Picked a quote-on-site item by mistake: ${label}`);
      await target.click();
      const status = book.getByRole('status');
      await poll(async () => /Added to/.test(await status.first().innerText().catch(() => '')), { message: '"Added to" confirmation' });
      await book.getByRole('button', { name: /^(Close|Done)$/ }).first().click();
      const firstTab = page.getByRole('tablist', { name: 'Options' }).getByRole('tab').first();
      await poll(async () => /1 item/.test(await firstTab.innerText()), { message: 'the option to show 1 item' });
      await shot(mike, 'B5-estimate-built');

      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Send estimate' }).click();
      await visible(page.getByText('Estimate sent'), LONG);
      const estimate = await api(mike, 'GET', `/team/estimates/${flow.estimateId}`);
      const dto = estimate.estimate || estimate;
      const option = (dto.options || [])[0];
      flow.estimateTotalCents = option && option.pricing ? option.pricing.totalCents : null;
      if (!['sent', 'viewed'].includes(dto.status)) throw new Error(`Estimate status is ${dto.status}, expected sent`);
      await shot(mike, 'B5-estimate-sent');
      return `${dto.numberLabel || dto.displayNumber || flow.estimateId}: "${flow.itemName}"${flow.estimateTotalCents != null ? `, total ${money(flow.estimateTotalCents)}` : ''}`;
    }, { shots: [mike] });

    await step('B6', 'María approves and signs the estimate in her app (signature pad)', async () => {
      const page = maria.page;
      await page.goto(`${CLIENT_URL}/estimates/${flow.estimateId}`);
      await visible(page.getByRole('heading', { name: ESTIMATE_TITLE }), LONG);
      await visible(page.getByText(flow.itemName).first(), LONG);
      await measure(maria, 'estimate');
      await shot(maria, 'B6-estimate');
      await page.getByRole('button', { name: 'Approve and sign' }).click();
      await page.waitForURL(/\/sign\?option=/, { timeout: LONG });
      await page.getByLabel('Your full name').fill(CUSTOMER.name);
      await drawSignature(page);
      await measure(maria, 'sign');
      await page.getByRole('button', { name: 'Sign and approve' }).click();
      await visible(page.getByText('Approved and sealed'), LONG);
      await shot(maria, 'B6-signed');
      const estimate = await api(mike, 'GET', `/team/estimates/${flow.estimateId}`);
      const dto = estimate.estimate || estimate;
      if (dto.status !== 'approved') throw new Error(`Estimate status is ${dto.status}, expected approved`);
      return `signed as "${CUSTOMER.name}", status approved`;
    }, { shots: [maria] });

    await step('B7', 'Mike completes the job (work summary); the invoice is created', async () => {
      const page = mike.page;
      await page.goto(`${TEAM_URL}/field/jobs/${flow.jobId}`);
      await visible(page.getByText(flow.jobNumber).first(), LONG);
      await page.getByRole('button', { name: 'Complete job' }).click();
      const sheet = page.getByRole('dialog');
      await sheet.getByLabel(/Work summary/).fill(WORK_SUMMARY);
      await sheet.getByRole('button', { name: /^Complete (the job|& create invoice)$/ }).click();
      await visible(page.getByText('Job completed'), LONG);
      await shot(mike, 'B7-completed');
    }, { shots: [mike] });

    await step('B8', 'Exactly one invoice exists for the job', async () => {
      const list = await api(owner, 'GET', '/team/invoices', { query: { jobId: flow.jobId, limit: 10 } });
      const items = (list.items || []).filter((i) => i.status !== 'void');
      if (items.length !== 1) throw new Error(`${items.length} invoice(s) for ${flow.jobNumber}: ${items.map((i) => `${i.numberLabel} ${i.status}`).join(', ')}`);
      const detail = await api(owner, 'GET', `/team/invoices/${items[0].id}`);
      const inv = detail.invoice || detail;
      flow.invoice = { ...items[0], ...inv };
      if (flow.invoice.status === 'paid') throw new Error(`Invoice ${flow.invoice.numberLabel} is already paid before any payment`);
      return `${flow.invoice.numberLabel} ${flow.invoice.status}, total ${money(flow.invoice.totalCents)}`;
    });

    await step('B9', 'Mike records a cash payment for the full balance', async () => {
      const page = mike.page;
      await page.goto(`${TEAM_URL}/field/jobs/${flow.jobId}?tab=invoice`);
      await visible(page.getByText(flow.jobNumber).first(), LONG);
      const invoiceTab = page.getByRole('tab', { name: /Invoice/ });
      if ((await invoiceTab.count()) && (await invoiceTab.first().getAttribute('aria-selected')) !== 'true') await invoiceTab.first().click();
      await visible(page.getByText(money(flow.invoice.totalCents)).first(), LONG);
      await measure(mike, 'invoice-tab');
      await page.getByRole('button', { name: 'Collect payment' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('radio', { name: 'Cash' }).or(dialog.getByRole('button', { name: 'Cash' })).first().click();
      const amount = dialog.getByLabel('Cash received');
      await visible(amount);
      const value = await amount.inputValue();
      if (value !== (flow.invoice.totalCents / 100).toFixed(2)) throw new Error(`Cash received shows ${value}, expected ${(flow.invoice.totalCents / 100).toFixed(2)}`);
      await dialog.getByRole('button', { name: new RegExp(`^Record ${escapeRegExp(money(flow.invoice.totalCents))} cash$`) }).click();
      await visible(page.getByText('Cash payment recorded'), LONG);
      await shot(mike, 'B9-cash-recorded');
      await dialog.getByRole('button', { name: /^(Done|Close)$/ }).first().click();
      await visible(page.getByText('Paid in full').first(), LONG);
      const detail = await api(owner, 'GET', `/team/invoices/${flow.invoice.id}`);
      const inv = detail.invoice || detail;
      if (inv.status !== 'paid') throw new Error(`Invoice status is ${inv.status}, expected paid`);
      await shot(mike, 'B9-paid');
      return `${flow.invoice.numberLabel} paid ${money(flow.invoice.totalCents)} in cash`;
    }, { shots: [mike] });

    await step('B10', 'María sees the paid invoice in her app', async () => {
      const page = maria.page;
      await page.goto(`${CLIENT_URL}/invoices/${flow.invoice.id}`);
      await visible(page.getByText(money(flow.invoice.totalCents)).first(), LONG);
      await visible(page.getByText(/\bPaid\b/).first(), LONG);
      await countIs(page.getByRole('link', { name: /^Pay / }), 0);
      await measure(maria, 'invoice');
      await shot(maria, 'B10-invoice-paid');
      await page.goto(`${CLIENT_URL}/billing?tab=bills`);
      await visible(page.locator(`a[href*="/invoices/${flow.invoice.id}"]`), LONG);
      await measure(maria, 'billing');
      await shot(maria, 'B10-billing');
    }, { shots: [maria] });

    await step('B11', 'The owner sees the invoice paid in Invoices, and the money on Today and Reports', async () => {
      const page = owner.page;
      const inv = flow.invoice;
      // Invoices: the paid tab, searched by number (fallbacks: bare number, no search).
      let row = null;
      for (const q of [inv.numberLabel, String(inv.number), '']) {
        await page.goto(`${TEAM_URL}/invoices?tab=paid${q ? `&q=${encodeURIComponent(q)}` : ''}`);
        const candidate = page.getByRole('row').filter({ hasText: inv.numberLabel });
        try {
          await visible(candidate, 8_000);
          row = candidate.first();
          break;
        } catch {
          row = null;
        }
      }
      if (!row) throw new Error(`Invoice ${inv.numberLabel} not found under Invoices → Paid`);
      await visible(row.getByText('Paid', { exact: true }));
      await shot(owner, 'B11-invoices');

      // Today: collected today (owner-only KPI) covers this payment.
      const dashboard = await api(owner, 'GET', '/team/dashboard');
      const payments = dashboard.payments || (dashboard.dashboard && dashboard.dashboard.payments);
      if (!payments) throw new Error('The dashboard has no payments block for the owner');
      if (payments.collectedTodayCents < inv.totalCents) throw new Error(`Collected today is ${money(payments.collectedTodayCents)}, less than the ${money(inv.totalCents)} just paid`);
      await page.goto(`${TEAM_URL}/today`);
      await visible(page.getByText('Collected today'), LONG);
      await visible(page.getByText(money(payments.collectedTodayCents)).first(), LONG);
      await shot(owner, 'B11-today');

      // Reports: this month's collected total covers it too.
      const today = zonedNow().date;
      const summary = await api(owner, 'GET', '/team/reports/summary', { query: { from: `${today.slice(0, 7)}-01`, to: today } });
      const collected = summary.collected && summary.collected.totalCents;
      if (typeof collected !== 'number') throw new Error(`Unexpected report summary: ${JSON.stringify(summary).slice(0, 200)}`);
      if (collected < inv.totalCents) throw new Error(`Reports collected is ${money(collected)}, less than the ${money(inv.totalCents)} just paid`);
      await page.goto(`${TEAM_URL}/reports`);
      await visible(page.getByText('Collected', { exact: true }), LONG);
      await visible(page.getByText(money(collected)).first(), LONG);
      await shot(owner, 'B11-reports');
      return `${inv.numberLabel} Paid · collected today ${money(payments.collectedTodayCents)} · collected this month ${money(collected)}`;
    }, { shots: [owner] });

    // ------------------------------------------------------------------ C. who sees what
    await check('C1', 'Technician Mike cannot open office pages (/reports, /settings, /team, /jobs/:id)', async () => {
      const page = mike.page;
      const paths = ['/reports', '/settings', '/team', ...(flow.jobId ? [`/jobs/${flow.jobId}`] : ['/jobs'])];
      for (const p of paths) {
        await page.goto(`${TEAM_URL}${p}`);
        await visible(page.getByRole('heading', { name: "You don't have access to this page" }), LONG);
        await measure(mike, `no-access${p}`);
      }
      await shot(mike, 'C1-no-access');
      return paths.join(', ');
    }, { shots: [mike] });

    await check('C2', "Mike cannot open another technician's job by its link", async () => {
      const staff = await api(dispatcher, 'GET', '/team/staff');
      const people = staff.items || staff;
      const carlos = people.find((s) => s.email === STAFF.carlos.email || s.name === STAFF.carlos.name);
      const mikeStaff = people.find((s) => s.email === STAFF.mike.email || s.name === STAFF.mike.name);
      if (!carlos || !mikeStaff) throw new Error('Could not find Carlos / Mike in /team/staff');
      const jobs = await api(dispatcher, 'GET', '/team/jobs', { query: { technicianId: carlos.id, limit: 50 } });
      const other = (jobs.items || []).find((j) => j.status !== 'canceled' && !(j.technicians || []).some((t) => t.id === mikeStaff.id));
      if (!other) throw new Error('No job assigned to Carlos alone was found to try');
      const page = mike.page;
      await page.goto(`${TEAM_URL}/field/jobs/${other.id}`);
      await visible(page.getByRole('heading', { name: 'Job not found' }), LONG);
      await countIs(page.getByText(other.customer.displayName), 0);
      await measure(mike, 'other-tech-job');
      await shot(mike, 'C2-job-not-found');
      return `${other.displayNumber || other.id} (${other.customer.displayName}, Carlos) → "Job not found", no customer data on screen`;
    }, { shots: [mike] });

    await check('C3', 'The dispatcher sees no costs or margins on the price book (screen and data), and no Reports', async () => {
      const page = dispatcher.page;
      await page.goto(`${TEAM_URL}/pricebook`);
      await visible(page.getByText(/^Showing \d+ of \d+ items$/), LONG);
      await countIs(page.getByText('Costs and margins are visible only to you.'), 0);
      await page.getByRole('button', { name: /^Open / }).first().click();
      const sheet = page.getByRole('dialog');
      await visible(sheet.getByRole('textbox', { name: /^Price/ }));
      await countIs(sheet.getByRole('textbox', { name: /^Cost/ }), 0);
      await countIs(sheet.getByRole('textbox', { name: /^Internal notes/ }), 0);
      await shot(dispatcher, 'C3-pricebook-item');
      await page.keyboard.press('Escape');
      const body = JSON.stringify(await api(dispatcher, 'GET', '/team/pricebook', { query: { limit: 100 } }));
      if (/"(unitCostCents|costCents|marginCents)":\s*\d/.test(body)) throw new Error('The price book data sent to the dispatcher contains costs');
      await page.goto(`${TEAM_URL}/reports`);
      await visible(page.getByRole('heading', { name: "You don't have access to this page" }), LONG);
      const reports = await dispatcher.page.request.get(`${TEAM_URL}/api/v1/team/reports/summary`, { headers: { 'X-Requested-With': 'ias-app', Origin: TEAM_URL } });
      if (reports.status() !== 403) throw new Error(`GET /team/reports/summary as dispatcher answered ${reports.status()}, expected 403`);
      return 'no cost field, no cost in the data, /reports refused (screen and API 403)';
    }, { shots: [dispatcher] });

    await check('C4', 'María gets "not found" on another customer\'s estimate link', async () => {
      const list = await api(dispatcher, 'GET', '/team/estimates', { query: { limit: 50 } });
      const other = (list.items || []).find((e) => e.customerName && e.customerName !== CUSTOMER.name);
      if (!other) throw new Error('No estimate of another customer was found to try');
      const page = maria.page;
      await page.goto(`${CLIENT_URL}/estimates/${other.id}`);
      await visible(page.getByText(/We couldn.t find this|can.t find this estimate|No encontramos/), LONG);
      await countIs(page.getByText(other.title), 0);
      await countIs(page.getByRole('button', { name: /Approve and sign|Try again/ }), 0);
      await measure(maria, 'other-estimate');
      await shot(maria, 'C4-estimate-not-found');
      await page.goto(`${CLIENT_URL}/estimates/${other.id}/sign`);
      await countIs(page.getByText(other.title), 0);
      await countIs(page.getByRole('button', { name: /Sign and approve/ }), 0);
      return `${other.numberLabel || other.id} ("${other.title}", ${other.customerName}) → not found, nothing to sign`;
    }, { shots: [maria] });

    await check('C5', 'A signed-out visitor is sent to sign-in from protected URLs (both apps)', async () => {
      const context = await browser.newContext({ locale: 'en-US', timezoneId: TIME_ZONE, viewport: DESKTOP });
      try {
        const page = await context.newPage();
        await page.goto(`${TEAM_URL}/today`);
        await page.waitForURL(/\/sign-in/, { timeout: LONG });
        if (!/from=%2Ftoday/.test(page.url())) throw new Error(`Team app sent the visitor to ${page.url()} (expected /sign-in?from=%2Ftoday)`);
        await visible(page.getByRole('heading', { name: 'Sign in', exact: true }), LONG);
        await page.goto(`${TEAM_URL}/field/jobs/${flow.jobId || '00000000-0000-4000-8000-000000000000'}`);
        await page.waitForURL(/\/sign-in/, { timeout: LONG });
        await page.goto(`${CLIENT_URL}/visits`);
        await page.waitForURL(/\/(welcome|sign-in)/, { timeout: LONG });
        await page.goto(`${CLIENT_URL}/invoices/${flow.invoice ? flow.invoice.id : '00000000-0000-4000-8000-000000000000'}`);
        await page.waitForURL(/\/(welcome|sign-in)/, { timeout: LONG });
        return 'team → /sign-in?from=…, customer → /welcome or /sign-in';
      } finally {
        await context.close();
      }
    });

    // ------------------------------------------------------------------ D. phones, errors, retry
    await check('D1', 'No horizontal overflow on the phone screens visited (Mike and María)', async () => {
      const bad = [];
      let total = 0;
      for (const actor of [mike, maria]) {
        for (const m of actor.overflow) {
          total += 1;
          if (m.delta === null || m.delta > 0) bad.push(`${actor.name} ${m.label} ${m.url}: ${m.delta === null ? m.error : `+${m.delta}px`}`);
        }
      }
      if (bad.length) throw new Error(bad.join(' | '));
      return `${total} screens measured, none wider than the viewport`;
    });

    await check('D2', 'No console errors, uncaught exceptions or 5xx responses in any of the four contexts', async () => {
      const bad = [];
      for (const actor of actors) for (const e of actor.errors) bad.push(`${actor.name}: ${e}`);
      const noise = actors.reduce((n, a) => n + a.noise.length, 0);
      if (bad.length) throw new Error(`${bad.length} error(s): ${[...new Set(bad)].slice(0, 8).join(' | ')}`);
      return noise ? `clean (ignored ${noise} dev-server line(s): HMR websocket / [vite])` : 'clean';
    });

    await check('D3', 'Offline retry: an action tried without network shows a visible message and succeeds once the network is back', async () => {
      if (!retry.outcome) throw new Error('The offline attempt did not run (B1 was skipped or failed before it)');
      const message = retry.offlineMessages.find((t) => /connection|offline|internet|try again|went wrong|no funcion|sin conexi/i.test(t));
      const succeeded = /succeeded|created/.test(retry.outcome);
      if (!message && succeeded) throw new Error(`No visible message while offline (the button stayed on "Sending…"); the request ${retry.outcome}`);
      if (!succeeded) throw new Error(`The request did not go through after reconnecting (${retry.outcome})`);
      return `offline: "${message}" → online: ${retry.outcome}`;
    });

    await check('D4', 'Team app shows an offline banner while the phone has no network, and hides it when it is back', async () => {
      const page = mike.page;
      await page.goto(`${TEAM_URL}/field`);
      await visible(page.getByRole('heading', { name: /Good (morning|afternoon|evening), Mike/ }), LONG);
      await mike.context.setOffline(true);
      try {
        const banner = page.getByRole('status').filter({ hasText: /offline|connection|sin conexión/i });
        await visible(banner, 8_000);
        await shot(mike, 'D4-offline-banner');
        const text = (await banner.first().innerText()).trim();
        await mike.context.setOffline(false);
        await gone(banner, SHORT);
        return `"${text}"`;
      } finally {
        await mike.context.setOffline(false);
      }
    }, { shots: [mike] });
  } finally {
    await finish(browser, actors);
  }
}

async function finish(browser, actors) {
  const counts = { PASS: 0, FAIL: 0, SKIP: 0 };
  for (const r of results) counts[r.status] += 1;
  const summary = {
    runId: RUN_ID,
    teamUrl: TEAM_URL,
    clientUrl: CLIENT_URL,
    tag: TAG,
    counts,
    results,
    overflow: Object.fromEntries(actors.filter((a) => a.phone).map((a) => [a.name, a.overflow])),
    consoleErrors: Object.fromEntries(actors.map((a) => [a.name, a.errors])),
    toolingNoise: Object.fromEntries(actors.map((a) => [a.name, a.noise])),
  };
  fs.writeFileSync(path.join(RUN_DIR, 'results.json'), JSON.stringify(summary, null, 2));
  log('');
  log('Summary');
  for (const r of results) log(`  ${r.status.padEnd(4)} ${r.id.padEnd(13)} ${r.title}${r.detail ? ` — ${r.detail}` : ''}`);
  log(`PASS ${counts.PASS} · FAIL ${counts.FAIL} · SKIP ${counts.SKIP} · screenshots and results.json in ${path.relative(ROOT, RUN_DIR)}`);
  fs.writeFileSync(path.join(RUN_DIR, 'log.txt'), `${logLines.join('\n')}\n`);
  for (const actor of actors) await actor.context.close().catch(() => undefined);
  await browser.close().catch(() => undefined);
  process.exitCode = counts.FAIL ? 1 : 0;
}

main().catch((err) => {
  log(`Unexpected problem: ${err && err.stack ? err.stack : err}`);
  process.exitCode = 1;
});
