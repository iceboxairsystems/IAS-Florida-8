/**
 * Smoke pass in Spanish with the light "sol" theme over the main screens of
 * both apps: every screen renders, no translation key or {placeholder} shows
 * up raw, no English navigation is left behind, and the console stays clean.
 */
import { expect, test, type Page } from '@playwright/test';
import { customerActor, staffActor, type Actor } from '../support/actors';
import { one } from '../support/db';
import { CLIENT_URL, TEAM_URL } from '../support/env';

/** Every dictionary prefix of the apps (a key rendered raw looks like "field.action.start"). */
const KEY_PREFIXES = [
  'account', 'addMethod', 'address', 'app', 'auth', 'autopay', 'backups', 'bill', 'billing', 'blocked', 'channel', 'code',
  'common', 'conflict', 'consent', 'county', 'customers', 'delete', 'drawer', 'equipment', 'estimate', 'estimates', 'field',
  'history', 'home', 'import', 'interval', 'invoices', 'job', 'jobForm', 'jobType', 'jobs', 'mem', 'memberships', 'message',
  'methods', 'myHome', 'nav', 'pay', 'payment', 'payments', 'pending', 'photo', 'pricebook', 'profile', 'register',
  'registrations', 'reports', 'request', 'requests', 'result', 'role', 'schedule', 'scheduleForm', 'sealed', 'settings', 'sign',
  'signature', 'signin', 'status', 'team', 'templates', 'today', 'ui', 'visit', 'visits', 'warning', 'welcome', 'window',
];
const RAW_KEY = new RegExp(`(?<![\\w@/.-])(?:${KEY_PREFIXES.join('|')})\\.[a-zA-Z][\\w]*(?:\\.[\\w]+)*(?![\\w@/-])`);
/** A single-brace {var} left in a translated text ({{var}} chips in the message editor are meant to be shown). */
const RAW_PLACEHOLDER = /(?<!\{)\{[a-zA-Z]+\}(?!\})/;

async function checkScreen(actor: Actor, url: string, ready: (page: Page) => Promise<void>) {
  const { page } = actor;
  await page.goto(url);
  await ready(page);
  await page.waitForLoadState('networkidle');
  // Let skeletons resolve before reading the text.
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 10_000 }).catch(() => undefined);
  const text = await page.locator('body').innerText();
  expect(text.match(RAW_KEY)?.[0], `raw translation key on ${url}`).toBeUndefined();
  expect(text.match(RAW_PLACEHOLDER)?.[0], `raw {placeholder} on ${url}`).toBeUndefined();
  expect(await page.evaluate(() => [document.documentElement.lang, document.documentElement.dataset.theme])).toEqual(['es', 'sol']);
  expect(actor.errors, `console errors on ${url}`).toEqual([]);
}

const visibleMain = async (page: Page) => {
  await expect(page.locator('main').first()).toBeVisible();
};

test('team app, office screens (owner)', async ({ browser }) => {
  const owner = await staffActor(browser, 'owner', { language: 'es', theme: 'sol' });
  const sofia = await one<{ id: string }>(`SELECT id FROM customers WHERE first_name = 'Sofia' AND last_name = 'Valdes'`);
  const invoice = await one<{ id: string }>(`SELECT id FROM invoices WHERE customer_id = $1 AND status = 'paid' LIMIT 1`, [sofia.id]);
  const job = await one<{ id: string }>(`SELECT id FROM jobs WHERE customer_id = $1 AND status = 'completed' LIMIT 1`, [sofia.id]);
  const estimate = await one<{ id: string }>(`SELECT id FROM estimates WHERE customer_id = $1 AND status = 'approved' LIMIT 1`, [sofia.id]);

  await checkScreen(owner, `${TEAM_URL}/today`, async (page) => {
    await expect(page.getByRole('heading', { name: /Buenos días/ })).toBeVisible();
    const nav = page.getByRole('navigation').first();
    for (const label of ['Hoy', 'Agenda', 'Clientes', 'Presupuestos', 'Facturas', 'Reportes', 'Configuración']) {
      await expect(nav.getByRole('link', { name: label, exact: true })).toBeVisible();
    }
  });
  for (const path of [
    '/schedule',
    '/jobs',
    `/jobs/${job.id}`,
    '/requests',
    '/registrations',
    '/customers',
    `/customers/${sofia.id}`,
    '/memberships',
    '/estimates',
    `/estimates/${estimate.id}`,
    '/invoices',
    `/invoices/${invoice.id}`,
    '/pricebook',
    '/reports',
    '/team',
    '/settings',
    '/settings/messages',
    '/settings/backups',
    '/me',
  ]) {
    await checkScreen(owner, `${TEAM_URL}${path}`, visibleMain);
  }
  await owner.close();
});

test('team app, technician screens on a phone', async ({ browser }) => {
  const tech = await staffActor(browser, 'carlos', { phone: true, language: 'es', theme: 'sol' });
  const sofia = await one<{ id: string }>(`SELECT id FROM customers WHERE first_name = 'Sofia' AND last_name = 'Valdes'`);
  const job = await one<{ id: string }>(`SELECT id FROM jobs WHERE customer_id = $1 AND status = 'completed' LIMIT 1`, [sofia.id]);

  await checkScreen(tech, `${TEAM_URL}/field`, async (page) => {
    await expect(page.getByRole('heading', { name: /Buenos días, Carlos/ })).toBeVisible();
    // The phone tab bar of the field and estimates areas follows the language too.
    const tabs = page.getByRole('navigation', { name: /principal|primary/i });
    await expect(tabs.getByRole('link', { name: 'Mi día' })).toBeVisible();
    await expect(tabs.getByRole('link', { name: 'Presupuestos' })).toBeVisible();
  });
  for (const tab of ['equipment', 'photos', 'estimate', 'invoice', 'activity']) {
    await checkScreen(tech, `${TEAM_URL}/field/jobs/${job.id}?tab=${tab}`, visibleMain);
  }
  await checkScreen(tech, `${TEAM_URL}/estimates`, visibleMain);

  // Switching the language in the profile updates the navigation right away.
  const tabs = tech.page.getByRole('navigation', { name: /principal|primary/i });
  await tech.page.goto(`${TEAM_URL}/me`);
  await tech.page.getByRole('combobox', { name: 'Idioma' }).selectOption('en');
  await tech.page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(tabs.getByRole('link', { name: 'My day' })).toBeVisible();
  await expect(tabs.getByRole('link', { name: 'Estimates' })).toBeVisible();
  await tech.page.getByRole('combobox', { name: 'Language' }).selectOption('es');
  await tech.page.getByRole('button', { name: 'Save changes' }).click();
  await expect(tabs.getByRole('link', { name: 'Mi día' })).toBeVisible();
  await expect(tabs.getByRole('link', { name: 'Presupuestos' })).toBeVisible();
  expect(tech.errors).toEqual([]);
  await tech.close();
});

test('client app, main screens (María, a Spanish-speaking member)', async ({ browser }) => {
  const maria = await customerActor(browser, '3055550110', '+13055550110', { language: 'es', theme: 'sol' });
  const estimate = await one<{ id: string }>(
    `SELECT e.id FROM estimates e JOIN customers c ON c.id = e.customer_id WHERE c.first_name = 'María' LIMIT 1`,
  ).catch(() => null);
  const invoice = await one<{ id: string }>(
    `SELECT i.id FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE c.first_name = 'María' AND i.status <> 'draft' LIMIT 1`,
  );
  await checkScreen(maria, `${CLIENT_URL}/`, async (page) => {
    await expect(page.getByRole('heading', { name: /Buenos días, María/ })).toBeVisible();
    const nav = page.getByRole('navigation').first();
    for (const label of ['Inicio', 'Visitas']) await expect(nav.getByRole('link', { name: label })).toBeVisible();
  });
  const paths = [
    '/my-home',
    '/visits',
    '/visits?tab=past',
    '/visits?tab=requests',
    '/request',
    '/billing',
    '/billing?tab=estimates',
    `/invoices/${invoice.id}`,
    '/payments',
    '/payment-methods',
    '/membership',
    '/account',
  ];
  if (estimate) paths.push(`/estimates/${estimate.id}`);
  for (const path of paths) await checkScreen(maria, `${CLIENT_URL}${path}`, visibleMain);
  await maria.close();
});
