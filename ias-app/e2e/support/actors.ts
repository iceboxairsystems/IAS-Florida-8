/**
 * People in the journeys: each one gets their own browser context (own
 * cookies), with the browser clock shifted like the API's, and pages that
 * fail the test on uncaught errors.
 *
 * Staff sign in through the real screens once (owner and dispatcher enroll
 * two-step verification, computing the authenticator code from the setup
 * key); the session is then reused from a saved storage state.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, request, type APIRequestContext, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test';
import { CLIENT_URL, DEMO_PASSWORD, RUN_DIR, STAFF, TEAM_URL, now, type StaffKey } from './env';
import { messageCount, waitForCode } from './messages';
import { hotp, totpStep } from './totp';

export const PHONE_VIEWPORT = { width: 390, height: 844 } as const;

export interface Actor {
  context: BrowserContext;
  page: Page;
  /** Console errors and uncaught exceptions seen on any page of this context. */
  errors: string[];
  close(): Promise<void>;
}

/**
 * Console noise that isn't an app error. Failed requests are judged from the
 * network instead (an API answering 4xx on purpose also logs "Failed to load resource").
 */
const IGNORED_CONSOLE = [/Failed to load resource/, /\[vite\]/, /Download the React DevTools/];

/** Server errors that are expected in this environment: Stripe isn't configured, so card payments answer 503. */
const EXPECTED_SERVER_ERRORS = [/\/(payment-intent|setup-intent)$/];

export async function newActor(
  browser: Browser,
  options: BrowserContextOptions & { phone?: boolean; theme?: 'dark' | 'sol'; language?: 'en' | 'es' } = {},
): Promise<Actor> {
  const { phone, theme, language, ...contextOptions } = options;
  // E2E_VIDEO_DIR=<folder> records every phone screen (used for walkthrough videos).
  const videoDir = process.env.E2E_VIDEO_DIR;
  const context = await browser.newContext({
    ...(phone ? { viewport: PHONE_VIEWPORT, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
    ...(phone && videoDir
      ? { recordVideo: { dir: videoDir, size: { width: PHONE_VIEWPORT.width * 2, height: PHONE_VIEWPORT.height * 2 } } }
      : {}),
    ...contextOptions,
  });
  await context.clock.install({ time: now() });
  if (theme || language) {
    await context.addInitScript(
      ([themeValue, languageValue]) => {
        try {
          if (themeValue) localStorage.setItem('ias.theme', themeValue);
          if (languageValue) localStorage.setItem('ias.language', languageValue);
        } catch {
          /* storage blocked */
        }
      },
      [theme ?? '', language ?? ''] as const,
    );
  }
  const errors: string[] = [];
  const watch = (page: Page) => {
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const text = message.text();
      if (IGNORED_CONSOLE.some((pattern) => pattern.test(text))) return;
      errors.push(`console: ${text}`);
    });
    page.on('response', (response) => {
      if (response.status() < 500) return;
      const path = new URL(response.url()).pathname;
      if (EXPECTED_SERVER_ERRORS.some((pattern) => pattern.test(path))) return;
      errors.push(`HTTP ${response.status()} ${response.request().method()} ${path}`);
    });
  };
  context.on('page', watch);
  const page = await context.newPage();
  return { context, page, errors, close: () => context.close() };
}

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

interface SecretStore {
  [email: string]: { secret: string; lastStep: number };
}
const SECRETS_FILE = path.join(RUN_DIR, 'totp-secrets.json');
const storageFile = (who: StaffKey) => path.join(RUN_DIR, `state-${who}.json`);

function readSecrets(): SecretStore {
  return existsSync(SECRETS_FILE) ? (JSON.parse(readFileSync(SECRETS_FILE, 'utf8')) as SecretStore) : {};
}
function writeSecrets(store: SecretStore): void {
  writeFileSync(SECRETS_FILE, JSON.stringify(store, null, 2));
}

/** A fresh authenticator code that wasn't used yet (the API accepts each 30 s step once, ±1 step). */
export async function nextTotpCode(email: string): Promise<string> {
  const store = readSecrets();
  const entry = store[email];
  if (!entry) throw new Error(`No authenticator secret saved for ${email}`);
  let current = totpStep(now().getTime());
  let step = Math.max(current, entry.lastStep + 1);
  while (step > current + 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    current = totpStep(now().getTime());
  }
  step = Math.max(current, entry.lastStep + 1);
  store[email] = { ...entry, lastStep: step };
  writeSecrets(store);
  return hotp(entry.secret, step);
}

/** Signs in on the team app's sign-in screen, including two-step setup or verification. */
export async function signInStaffUi(page: Page, who: StaffKey): Promise<void> {
  const { email } = STAFF[who];
  await page.goto(`${TEAM_URL}/sign-in`);
  await page.getByLabel(/^(Email|Correo)\b/).fill(email);
  await page.getByLabel(/^(Password|Contraseña)\b/).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: /^(Sign in|Entrar)$/ }).click();

  const enroll = page.getByRole('heading', { name: /Set up two-step verification|Activa la verificación/ });
  const verify = page.getByRole('heading', { name: /Enter your code|Escribe tu código/ });
  const shell = page.getByRole('navigation').first();
  await expect(enroll.or(verify).or(shell)).toBeVisible({ timeout: 20_000 });

  if (await enroll.isVisible()) {
    const key = page.locator('code').filter({ hasText: /^[A-Z2-7 ]{16,}$/ });
    await expect(key).toBeVisible();
    const secret = (await key.innerText()).replace(/\s+/g, '');
    const store = readSecrets();
    store[email] = { secret, lastStep: 0 };
    writeSecrets(store);
    await page.getByLabel(/6-digit code|Código de 6 dígitos/).fill(await nextTotpCode(email));
    await page.getByRole('button', { name: /Turn on two-step verification|Activar la verificación/ }).click();
    await expect(page.getByRole('heading', { name: /Save your recovery codes|recuperación/ })).toBeVisible();
    await page.getByLabel(/I've saved my recovery codes|guardé/i).check();
    await page.getByRole('button', { name: /Continue to IAS Team|Continuar/ }).click();
  } else if (await verify.isVisible()) {
    await page.getByLabel(/6-digit code|Código de 6 dígitos/).fill(await nextTotpCode(email));
  }
  await expect(page).not.toHaveURL(/\/(sign-in|two-step)/, { timeout: 20_000 });
}

/** A staff member's browser, signed in (through the UI the first time, then from the saved session). */
export async function staffActor(browser: Browser, who: StaffKey, options: Parameters<typeof newActor>[1] = {}): Promise<Actor> {
  const file = storageFile(who);
  const actor = await newActor(browser, { ...options, ...(existsSync(file) ? { storageState: file } : {}) });
  if (!existsSync(file)) {
    await signInStaffUi(actor.page, who);
    await actor.context.storageState({ path: file });
  }
  return actor;
}

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

/** Signs a customer in on the client app with a text-message code read from the message log. */
export async function signInCustomerUi(page: Page, phoneDigits: string, phoneE164: string): Promise<void> {
  await page.goto(`${CLIENT_URL}/sign-in`);
  const since = messageCount();
  await page.getByLabel(/^(Mobile phone|Teléfono celular)$/).fill(phoneDigits);
  // "Sign in" / "Entrar" on a demo API that signs people in without a code.
  await page.getByRole('button', { name: /^(Send my code|Enviar mi código|Sign in|Entrar)$/ }).click();
  const code = await waitForCode(phoneE164, since);
  // Six digits sign in on their own.
  await page.getByLabel(/^(6-digit code|Código de 6 dígitos)$/).fill(code);
}

/**
 * Makes the signed-in customer's profile language match what the test asked for
 * (default English). The client app follows the profile after sign-in, so a
 * journey that wants Spanish screens needs a Spanish profile, and the next
 * journey with the same customer wants English back. Pending sign-ups can't edit
 * their profile yet; that's fine, they see the UI language.
 */
async function ensurePortalLanguage(page: Page, language: 'en' | 'es'): Promise<void> {
  const headers = { 'X-Requested-With': 'ias-app', Origin: CLIENT_URL };
  const me = await page.request.get(`${CLIENT_URL}/api/v1/portal/me`, { headers });
  if (!me.ok()) return;
  const current = (await me.json()) as { language?: string };
  if (current.language === language) return;
  const patched = await page.request.patch(`${CLIENT_URL}/api/v1/portal/me`, { headers, data: { language } });
  if (!patched.ok()) return;
  if (page.url().startsWith(CLIENT_URL)) {
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', language);
  }
}

/**
 * A customer's phone, signed in. The session is saved after the first sign-in
 * and reused (each phone gets at most 5 codes an hour).
 */
export async function customerActor(
  browser: Browser,
  phoneDigits: string,
  phoneE164: string,
  options: Parameters<typeof newActor>[1] = {},
): Promise<Actor> {
  const file = path.join(RUN_DIR, `state-customer-${phoneDigits}.json`);
  const actor = await newActor(browser, { phone: true, ...options, ...(existsSync(file) ? { storageState: file } : {}) });
  if (existsSync(file)) {
    await actor.page.goto(CLIENT_URL);
    const home = actor.page.getByRole('navigation').first();
    const signedOut = actor.page.getByRole('link', { name: /^(Sign in|Entrar)$/ }).or(actor.page.getByRole('button', { name: /^(Send my code|Enviar mi código|Sign in|Entrar)$/ }));
    await expect(home.or(signedOut).first()).toBeVisible();
    if (await home.isVisible()) {
      await ensurePortalLanguage(actor.page, options.language ?? 'en');
      return actor;
    }
  }
  await signInCustomerUi(actor.page, phoneDigits, phoneE164);
  await expect(actor.page.getByRole('navigation').first()).toBeVisible();
  await actor.context.storageState({ path: file });
  await ensurePortalLanguage(actor.page, options.language ?? 'en');
  return actor;
}

/** The API as a signed-in staff member (for test setup that isn't the point of the test). */
export async function staffApi(browser: Browser, who: StaffKey): Promise<APIRequestContext> {
  const file = storageFile(who);
  if (!existsSync(file)) await (await staffActor(browser, who)).close();
  return request.newContext({
    baseURL: `${TEAM_URL}/api/v1/`,
    storageState: file,
    extraHTTPHeaders: { 'X-Requested-With': 'ias-app', Origin: TEAM_URL },
  });
}
