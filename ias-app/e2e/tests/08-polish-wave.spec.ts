/**
 * The polish wave: English by default (whatever the device language), the
 * official logo in place, the grouped price book with the owner-only costs, the
 * technician's price list with subcategories, the commercial fee settings, and
 * calm screens when the device asks for less motion.
 */
import { expect, test, type Page } from '@playwright/test';
import { customerActor, newActor, staffActor, staffApi } from '../support/actors';
import { escapeRegExp, feeSettings, money, moneyInput, picks } from '../support/catalog';
import { one } from '../support/db';
import { CLIENT_URL, TEAM_URL, now } from '../support/env';
import { apiBodies } from '../support/flows';

/** <html lang> as the page has it right now. */
const htmlLang = (page: Page) => page.evaluate(() => document.documentElement.lang);

/** Animations that never end (pulsing dots, shimmers): none should run when the device asks for less motion. */
const endlessAnimations = (page: Page) =>
  page.evaluate(() => document.getAnimations().filter((a) => a.effect?.getTiming().iterations === Infinity).length);

test('English is the default for a Spanish-language device; the ES switch works and is remembered', async ({ browser }) => {
  // The customer app on a phone set to Spanish (US).
  const phone = await newActor(browser, { phone: true, locale: 'es-US' });
  const page = phone.page;
  await page.goto(`${CLIENT_URL}/welcome`);
  await expect(page.getByRole('heading', { name: 'Your cool home, handled.' })).toBeVisible();
  expect(await page.evaluate(() => navigator.language)).toBe('es-US');
  expect(await htmlLang(page)).toBe('en');
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Entrar' })).toHaveCount(0);

  const languages = page.getByRole('group', { name: 'Language' });
  await expect(languages.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
  await languages.getByRole('button', { name: 'Español' }).click();
  await expect(page.getByRole('heading', { name: 'Tu casa fresca, sin complicaciones.' })).toBeVisible();
  expect(await htmlLang(page)).toBe('es');
  expect(await page.evaluate(() => localStorage.getItem('ias.language'))).toBe('es');

  // The choice survives a reload and follows to the next screen.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Tu casa fresca, sin complicaciones.' })).toBeVisible();
  await page.getByRole('link', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  expect(await htmlLang(page)).toBe('es');
  expect(phone.errors).toEqual([]);
  await phone.close();

  // The team app on a Spanish-language computer.
  const laptop = await newActor(browser, { locale: 'es-US' });
  await laptop.page.goto(`${TEAM_URL}/sign-in`);
  await expect(laptop.page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(await htmlLang(laptop.page)).toBe('en');
  await laptop.page.getByRole('group', { name: 'Language' }).getByRole('button', { name: 'Español' }).click();
  await expect(laptop.page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible();
  await laptop.page.reload();
  await expect(laptop.page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible();
  expect(await htmlLang(laptop.page)).toBe('es');
  await laptop.page.getByRole('group', { name: 'Idioma' }).getByRole('button', { name: 'English' }).click();
  await expect(laptop.page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(laptop.errors).toEqual([]);
  await laptop.close();
});

test('the official logo is on both sign-in screens and in both shells', async ({ browser }) => {
  const drawn = async (logo: ReturnType<Page['getByRole']>) => {
    await expect(logo).toBeVisible();
    // A real vector drawing (mark, bar and wordmark), wider than it is tall.
    expect(await logo.locator('svg path').count()).toBeGreaterThan(2);
    const box = (await logo.boundingBox())!;
    expect(box.width).toBeGreaterThan(box.height * 2);
  };

  const visitor = await newActor(browser, { phone: true });
  await visitor.page.goto(`${CLIENT_URL}/sign-in`);
  await drawn(visitor.page.getByRole('img', { name: 'IAS Florida', exact: true }));
  await visitor.close();

  const laptop = await newActor(browser);
  await laptop.page.goto(`${TEAM_URL}/sign-in`);
  await drawn(laptop.page.getByRole('img', { name: 'IAS Florida Team' }).first());
  await laptop.close();

  const owner = await staffActor(browser, 'owner');
  await owner.page.goto(`${TEAM_URL}/today`);
  await expect(owner.page.getByRole('heading', { name: /Good morning/ })).toBeVisible();
  await drawn(owner.page.getByRole('img', { name: 'IAS Florida Team' }).first());
  expect(owner.errors).toEqual([]);
  await owner.close();

  // Sofia (registered in 01) on her phone: the top bar carries the logo.
  const customer = await customerActor(browser, '3055550177', '+13055550177');
  await customer.page.goto(CLIENT_URL);
  await expect(customer.page.getByRole('heading', { name: /Good morning, Sofia/ })).toBeVisible();
  await drawn(customer.page.getByRole('img', { name: 'IAS Florida', exact: true }).first());
  expect(customer.errors).toEqual([]);
  await customer.close();
});

test('the price book is grouped by category and subcategory, finds items by name and part number, and shows costs only to the owner', async ({ browser }) => {
  const book = await picks();
  const owner = await staffActor(browser, 'owner');
  const page = owner.page;
  await page.goto(`${TEAM_URL}/pricebook`);
  await expect(page.getByText(/^Showing \d+ of \d+ items$/)).toBeVisible();
  await expect(page.getByText('Costs and margins are visible only to you.')).toBeVisible();

  // Categories are sections with a heading each; the real list adds the Housecall subcategories under them.
  const repairSection = page.locator('section').filter({ has: page.getByRole('heading', { level: 2 }).filter({ hasText: /^Repair/ }) });
  const repairToggle = repairSection.getByRole('heading', { level: 2 }).getByRole('button');
  await expect(repairToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('heading', { level: 2 }).filter({ hasText: /^Materials/ })).toBeVisible();
  if (book.source === 'housecall') {
    const electrical = repairSection.getByRole('heading', { level: 3 }).filter({ hasText: /^Electrical/ });
    await expect(electrical).toBeVisible();
    await expect(page.getByRole('heading', { level: 3 }).filter({ hasText: /^Dual run capacitor/ })).toBeVisible();
    await expect(repairSection.getByRole('button', { name: `Open ${book.capacitorService.name}`, exact: true })).toBeVisible();
    // Collapsing a category hides its items and is remembered for this browser.
    await repairToggle.click();
    await expect(repairToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(repairSection.getByRole('heading', { level: 3 })).toHaveCount(0);
    await page.reload();
    await expect(repairToggle).toHaveAttribute('aria-expanded', 'false');
    await repairToggle.click();
    await expect(electrical).toBeVisible();
  }

  // Search by name: the capacitor repair shows up, with its code and price.
  const search = page.getByRole('searchbox', { name: 'Search' });
  await search.fill('capacitor');
  const capacitorRow = page.getByRole('button', { name: `Open ${book.capacitorService.name}`, exact: true });
  await expect(capacitorRow).toBeVisible();
  await expect(capacitorRow).toContainText(book.capacitorService.code);
  await expect(capacitorRow).toContainText(money(book.capacitorService.unitPriceCents));
  await expect(page.getByRole('button', { name: `Open ${book.uvLight.name}`, exact: true })).toHaveCount(0);

  // Search by part number (the Housecall materials carry one).
  if (book.withPartNumber) {
    await search.fill(book.withPartNumber.partNumber!);
    const partRow = page.getByRole('button', { name: `Open ${book.withPartNumber.name}`, exact: true });
    await expect(partRow).toBeVisible();
    await expect(partRow).toContainText(`P/N ${book.withPartNumber.partNumber}`);
    await expect(page.getByText(/^Showing 1 of \d+ items$/)).toBeVisible();
    // The owner reads the cost and the margin on the row and in the item sheet.
    await expect(partRow).toContainText(`Cost ${money(book.withPartNumber.unitCostCents!)}`);
    await expect(partRow).toContainText(/Margin \d+%/);
    await partRow.click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('textbox', { name: /^Cost/ })).toHaveValue(moneyInput(book.withPartNumber.unitCostCents!));
    await expect(sheet.getByRole('textbox', { name: /^Part number/ })).toHaveValue(book.withPartNumber.partNumber!);
    await expect(sheet.getByRole('textbox', { name: /^Internal notes/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  }
  // Nothing matches: a way back.
  await search.fill('zzzz-nothing');
  await expect(page.getByText('No items match your search')).toBeVisible();
  await page.getByRole('button', { name: 'Show all items' }).click();
  await expect(page.getByText(/^Showing \d+ of \d+ items$/)).toBeVisible();
  expect(owner.errors).toEqual([]);
  await owner.close();

  // The dispatcher gets the same list without costs, margins or internal notes: on screen and in the data.
  const dispatcher = await staffActor(browser, 'dispatcher');
  const data = await apiBodies(dispatcher.page, async () => {
    await dispatcher.page.goto(`${TEAM_URL}/pricebook`);
    await expect(dispatcher.page.getByText(/^Showing \d+ of \d+ items$/)).toBeVisible();
  });
  const main = dispatcher.page.locator('main');
  await expect(main).not.toContainText('Costs and margins are visible only to you.');
  await expect(main).not.toContainText(/\bMargin\b/);
  await expect(main).not.toContainText(/\bCost\b/);
  expect(data).not.toMatch(/"unitCostCents":\s*\d/);
  expect(data).not.toMatch(/"internalNotes":\s*"[^"]/);
  await dispatcher.page.getByRole('button', { name: `Open ${book.capacitorService.name}`, exact: true }).click();
  const sheet = dispatcher.page.getByRole('dialog');
  await expect(sheet.getByRole('textbox', { name: /^Price/ })).toHaveValue(moneyInput(book.capacitorService.unitPriceCents));
  await expect(sheet.getByRole('textbox', { name: /^Cost/ })).toHaveCount(0);
  await expect(sheet.getByRole('textbox', { name: /^Internal notes/ })).toHaveCount(0);
  expect(dispatcher.errors).toEqual([]);
  await dispatcher.close();
});

test('the technician adds price list items from a subcategory and by part number', async ({ browser }) => {
  const book = await picks();
  // A visit for Carlos later today (James Carter, no membership).
  const customer = await one<{ customer_id: string; property_id: string }>(
    `SELECT c.id AS customer_id, p.id AS property_id FROM customers c JOIN properties p ON p.customer_id = c.id
      WHERE c.first_name = 'James' AND c.last_name = 'Carter' LIMIT 1`,
  );
  const carlos = await one<{ id: string }>(`SELECT id FROM staff_users WHERE email = 'carlos@demo.iasflorida.com'`);
  const office = await staffApi(browser, 'dispatcher');
  const start = new Date(Math.ceil(now().getTime() / 1_800_000) * 1_800_000 + 3 * 3_600_000);
  const created = await office.post('team/jobs', {
    data: {
      customerId: customer.customer_id,
      propertyId: customer.property_id,
      type: 'service_call',
      summary: 'Outdoor unit hums but the fan does not spin',
      window: { start: start.toISOString(), end: new Date(start.getTime() + 7_200_000).toISOString() },
      technicianIds: [carlos.id],
      force: true,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const jobId = ((await created.json()) as { job: { id: string } }).job.id;
  await office.dispose();

  const tech = await staffActor(browser, 'carlos', { phone: true });
  const page = tech.page;
  await page.goto(`${TEAM_URL}/field/jobs/${jobId}?tab=estimate`);
  await page.getByRole('button', { name: 'Build estimate' }).click();
  const create = page.getByRole('dialog');
  await create.getByLabel('Title').fill('Condenser fan repair');
  await create.getByRole('switch', { name: /Start with 3 options/ }).uncheck();
  await create.getByRole('button', { name: 'Create estimate' }).click();
  await expect(page).toHaveURL(/\/estimates\/[0-9a-f-]{36}/);

  await page.getByRole('button', { name: 'Add from price list' }).click();
  const sheet = page.getByRole('dialog');
  const categories = sheet.getByRole('group', { name: 'Categories' });
  await expect(categories.getByRole('button', { name: /^All \d+/ })).toHaveAttribute('aria-pressed', 'true');
  await categories.getByRole('button', { name: /^Repair \d+/ }).click();
  const addButton = (name: string) => sheet.getByRole('button', { name: new RegExp(`Add ${escapeRegExp(name)}$`) });

  if (book.source === 'housecall') {
    // Repair splits into the Housecall subcategories; picking one narrows the list.
    const subcategories = sheet.getByRole('group', { name: 'Subcategories' });
    await expect(subcategories.getByRole('button', { name: /^All \d+/ })).toHaveAttribute('aria-pressed', 'true');
    await subcategories.getByRole('button', { name: /^Electrical \d+/ }).click();
    await expect(addButton(book.capacitorService.name)).toBeVisible();
    await expect(addButton(book.blowerMotor.name)).toHaveCount(0);
    // "Quote on site" items are labeled, never shown as free.
    await subcategories.getByRole('button', { name: /^Motors & Airflow \d+/ }).click();
    await expect(sheet.getByRole('button', { name: /Add Blower Motor Replacement \(ECM\) \(quote on site\)$/ })).toContainText('Quote on site');
    await expect(sheet.getByText('$0.00')).toHaveCount(0);
    await subcategories.getByRole('button', { name: /^Electrical \d+/ }).click();
  } else {
    await expect(sheet.getByRole('group', { name: 'Subcategories' })).toHaveCount(0);
  }
  await addButton(book.capacitorService.name).click();
  await expect(sheet.getByRole('status')).toContainText(`Added to Option 1: ${book.capacitorService.name}`);

  // The search box finds a part by its number (or by name on the starter list).
  const search = sheet.getByRole('combobox', { name: 'Search the price list' });
  const part = book.withPartNumber ?? book.capacitorExtra;
  await search.fill(book.withPartNumber ? book.withPartNumber.partNumber! : part.name);
  await page.getByRole('option', { name: new RegExp(escapeRegExp(part.name)) }).click();
  await expect(sheet.getByRole('status')).toContainText(`Added to Option 1: ${part.name}`);
  await sheet.getByRole('button', { name: /Close|Done/ }).first().click();

  const tab = page.getByRole('tablist', { name: 'Options' }).getByRole('tab').first();
  await expect(tab).toContainText('2 items');
  // The option's total is the priced one: the two items, plus the Saturday after-hours fee the booked
  // window carries (the fee follows the window, not the moment the technician taps "start") and tax.
  const estimateId = /\/estimates\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  const techApi = await staffApi(browser, 'carlos');
  const priced = (await (await techApi.get(`team/estimates/${estimateId}`)).json()) as {
    options: { pricing: { itemsCents: number; feesCents: number; totalCents: number; appliedRules: { code: string }[] } }[];
  };
  await techApi.dispose();
  const pricing = priced.options[0]!.pricing;
  expect(pricing.itemsCents).toBe(book.capacitorService.unitPriceCents + part.unitPriceCents);
  expect(pricing.appliedRules.map((r) => r.code)).toContain('after_hours_fee_charged');
  expect(pricing.feesCents).toBeGreaterThan(0);
  await expect(tab).toContainText(money(pricing.totalCents));
  await expect(page.getByText(book.capacitorService.name).first()).toBeVisible();
  await expect(page.getByText(part.name).first()).toBeVisible();
  expect(tech.errors).toEqual([]);
  await tech.close();
});

test('the commercial diagnostic fees are saved and shown again', async ({ browser }) => {
  const before = await feeSettings();
  const owner = await staffActor(browser, 'owner');
  const page = owner.page;
  await page.goto(`${TEAM_URL}/settings`);
  const group = page.getByRole('group', { name: 'Commercial fees' });
  const commercial = group.getByRole('textbox', { name: 'Commercial diagnostic', exact: true });
  const emergency = group.getByRole('textbox', { name: 'Commercial emergency diagnostic', exact: true });
  await expect(commercial).toHaveValue(moneyInput(before.commercialDiagnosticFeeCents));
  await expect(emergency).toHaveValue(moneyInput(before.commercialEmergencyDiagnosticFeeCents));
  await expect(group).toContainText('Charged on commercial jobs per the written agreement');

  await commercial.fill('475');
  await emergency.fill('650');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Settings saved')).toBeVisible();
  const after = await feeSettings();
  expect([after.commercialDiagnosticFeeCents, after.commercialEmergencyDiagnosticFeeCents]).toEqual([47_500, 65_000]);
  // Nothing else moved.
  expect(after.diagnosticFeeCents).toBe(before.diagnosticFeeCents);
  expect(after.afterHoursFeeCents).toBe(before.afterHoursFeeCents);

  await page.reload();
  await expect(group.getByRole('textbox', { name: 'Commercial diagnostic', exact: true })).toHaveValue('475.00');
  await expect(group.getByRole('textbox', { name: 'Commercial emergency diagnostic', exact: true })).toHaveValue('650.00');
  await expect(page.getByText(/Last changed .* by Luis Herrera/)).toBeVisible();
  expect(owner.errors).toEqual([]);
  await owner.close();
});

test('with "reduce motion" nothing moves on its own: no intro splash, no endless animations', async ({ browser }) => {
  // A fresh phone that asks for less motion: the welcome screen appears at once, without the intro.
  const calm = await newActor(browser, { phone: true, reducedMotion: 'reduce' });
  await calm.page.goto(`${CLIENT_URL}/welcome`);
  await expect(calm.page.getByRole('heading', { name: 'Your cool home, handled.' })).toBeVisible();
  expect(await calm.page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
  expect(await calm.page.locator('[role="presentation"]').count()).toBe(0);
  expect(await calm.page.evaluate(() => localStorage.getItem('ias.client.intro'))).toBeNull();
  expect(await endlessAnimations(calm.page)).toBe(0);
  await calm.page.goto(`${CLIENT_URL}/sign-in`);
  await expect(calm.page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(await endlessAnimations(calm.page)).toBe(0);
  expect(calm.errors).toEqual([]);
  await calm.close();

  // The same first open on a phone without the setting plays the intro once (so the check above means something).
  const lively = await newActor(browser, { phone: true });
  await lively.page.goto(`${CLIENT_URL}/welcome`);
  const intro = lively.page.locator('[role="presentation"]');
  await expect(intro).toBeVisible();
  await expect(intro).toBeHidden({ timeout: 5_000 });
  expect(await lively.page.evaluate(() => localStorage.getItem('ias.client.intro'))).toBe('1');
  await lively.page.reload();
  await expect(lively.page.getByRole('heading', { name: 'Your cool home, handled.' })).toBeVisible();
  expect(await intro.count()).toBe(0);
  expect(lively.errors).toEqual([]);
  await lively.close();

  // The office dashboard has live indicators (a job in progress): they hold still.
  const owner = await staffActor(browser, 'owner', { reducedMotion: 'reduce' });
  await owner.page.goto(`${TEAM_URL}/today`);
  await expect(owner.page.getByRole('heading', { name: /Good morning/ })).toBeVisible();
  await expect(owner.page.locator('[aria-busy="true"]')).toHaveCount(0);
  expect(await endlessAnimations(owner.page)).toBe(0);
  // Screens still change hands without the page transition: the old one leaves, the new one arrives.
  await owner.page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Schedule', exact: true }).click();
  await expect(owner.page).toHaveURL(/\/schedule$/);
  await expect(owner.page.getByRole('heading', { level: 1, name: 'Schedule' })).toBeVisible();
  await expect(owner.page.getByRole('heading', { name: /Good morning/ })).toHaveCount(0);
  await expect(owner.page.locator('[aria-busy="true"]')).toHaveCount(0);
  expect(await endlessAnimations(owner.page)).toBe(0);
  expect(owner.errors).toEqual([]);
  await owner.close();
});
