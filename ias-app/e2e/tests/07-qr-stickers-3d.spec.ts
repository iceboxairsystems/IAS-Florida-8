/**
 * QR stickers and the 3D drawing of the home: a technician prints the sticker
 * of María's outdoor unit; María scans it on her phone and lands on the unit,
 * then sees it in the 3D drawing of her home; a phone that isn't signed in gets
 * the IAS Florida page, signs in and comes back to the unit; another
 * customer's phone is told the unit isn't on their account.
 */
import { expect, test } from '@playwright/test';
import { customerActor, newActor, staffActor } from '../support/actors';
import { one } from '../support/db';
import { CLIENT_URL, TEAM_URL } from '../support/env';
import { messageCount, waitForCode } from '../support/messages';

test.describe.configure({ mode: 'serial' });

const MARIA = { digits: '3055550110', phone: '+13055550110' };
/** The customer who registered in 01-ideal-day. */
const SOFIA = { digits: '3055550177', phone: '+13055550177' };

let stickerUrl = '';
let unitId = '';

test('a. a technician prints the QR sticker of a unit at his job', async ({ browser }) => {
  // Carlos has a visit at María's home (J-1001); her outdoor unit gets a sticker.
  const job = await one<{ id: string; property_id: string }>(
    `SELECT j.id, j.property_id FROM jobs j
       JOIN customers c ON c.id = j.customer_id
       JOIN job_assignments a ON a.job_id = j.id
       JOIN staff_users s ON s.id = a.staff_user_id
      WHERE c.first_name = 'María' AND s.email = 'carlos@demo.iasflorida.com'
      ORDER BY j.number LIMIT 1`,
  );
  const unit = await one<{ id: string }>(`SELECT id FROM equipment WHERE property_id = $1 AND name = 'Outdoor unit'`, [job.property_id]);
  unitId = unit.id;

  const tech = await staffActor(browser, 'carlos', { phone: true });
  const page = tech.page;
  await page.goto(`${TEAM_URL}/field/jobs/${job.id}`);
  // The visit is done (it opens on the invoice); the units are under Findings.
  await page.getByRole('tab', { name: 'Findings' }).click();
  await page.getByRole('link', { name: 'Print the QR sticker of Outdoor unit' }).click();

  // The print view: one 2 × 2 in label with the QR code, the unit and the phone.
  await expect(page).toHaveURL(/\/stickers\?equipment=/);
  const sticker = page.getByRole('article', { name: 'Outdoor unit' });
  await expect(sticker).toBeVisible();
  await expect(sticker.getByRole('img', { name: 'Outdoor unit' })).toBeVisible();
  await expect(sticker).toContainText('Scan for service history');
  await expect(sticker).toContainText('Escanea para ver el historial');
  await expect(sticker).toContainText('(786) 372-7744');
  await expect(page.getByRole('button', { name: 'Print' })).toBeEnabled();

  // The link the QR code holds is shown on the page.
  const link = await page.getByText(/^Link:/).innerText();
  stickerUrl = /(https?:\/\/\S+\/q\/[2-9A-HJKMNP-Z]{12})/.exec(link)?.[1] ?? '';
  expect(stickerUrl.startsWith(`${CLIENT_URL}/q/`)).toBe(true);
  expect(await sticker.getAttribute('data-qr-url')).toBe(stickerUrl);
  const saved = await one<{ qr_token: string }>(`SELECT qr_token FROM equipment WHERE id = $1`, [unitId]);
  expect(stickerUrl).toBe(`${CLIENT_URL}/q/${saved.qr_token}`);

  // "Back" returns to the job.
  await page.getByRole('link', { name: 'Back' }).click();
  await expect(page).toHaveURL(new RegExp(`/field/jobs/${job.id}`));
  expect(tech.errors).toEqual([]);
  await tech.close();
});

test('b. the customer scans it: the unit opens, and "See it in your home" shows the 3D drawing', async ({ browser }) => {
  // María reads the app in Spanish.
  const maria = await customerActor(browser, MARIA.digits, MARIA.phone);
  const page = maria.page;
  await page.goto(stickerUrl);
  await expect(page).toHaveURL(new RegExp(`/equipment/${unitId}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Outdoor unit' })).toBeVisible();
  // Her own sticker, to reprint it.
  await expect(page.getByRole('img', { name: /Código QR que abre este equipo|QR code that opens this unit/ })).toBeVisible();

  await page.getByRole('link', { name: /Verlo en tu casa|See it in your home/ }).click();
  await expect(page).toHaveURL(/\/my-home#home-/);
  const drawing = page.locator('.stage canvas').first();
  await expect(drawing).toBeVisible();
  await expect(drawing).toHaveAttribute('role', 'img');
  await expect(drawing).toHaveAttribute('aria-label', /3D/);
  expect(await drawing.evaluate((c) => getComputedStyle(c).touchAction)).toBe('pan-y');
  await expect(page.getByText(/Arrastre para girar\. Toque un equipo\.|Drag to turn it\. Tap a unit\./).first()).toBeVisible();
  // The legend lists the same units, each linking to its page.
  const legend = page.getByRole('list', { name: /Equipos en|Units at/ }).first();
  await expect(legend.getByRole('link', { name: /Outdoor unit/ })).toHaveAttribute('href', `/equipment/${unitId}`);
  await expect(legend.getByRole('link', { name: /Air handler/ })).toBeVisible();
  expect(maria.errors).toEqual([]);
  await maria.close();
});

test('c. a phone that is not signed in gets the IAS Florida page, signs in and comes back to the unit', async ({ browser }) => {
  const visitor = await newActor(browser, { phone: true });
  const page = visitor.page;
  await page.goto(stickerUrl);
  await expect(page.getByRole('heading', { name: 'This is an IAS Florida unit' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Call (786) 372-7744' })).toHaveAttribute('href', 'tel:+17863727744');

  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/sign-in/);
  const since = messageCount();
  await page.getByLabel('Mobile phone').fill(MARIA.digits);
  await page.getByRole('button', { name: /^(Send my code|Sign in)$/ }).click();
  await page.getByLabel('6-digit code').fill(await waitForCode(MARIA.phone, since));

  await expect(page).toHaveURL(new RegExp(`/equipment/${unitId}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Outdoor unit' })).toBeVisible();
  expect(visitor.errors).toEqual([]);
  await visitor.close();
});

test("d. another customer's phone is told the unit isn't on their account", async ({ browser }) => {
  const sofia = await customerActor(browser, SOFIA.digits, SOFIA.phone);
  const page = sofia.page;
  await page.goto(stickerUrl);
  await expect(page.getByRole('heading', { name: /This unit isn’t on your account|Este equipo no está en tu cuenta/ })).toBeVisible();
  await expect(page).toHaveURL(stickerUrl);
  await expect(page.getByText('Outdoor unit')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Call \(786\) 372-7744|Llamar al \(786\) 372-7744/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Request a visit|Pedir una visita/ })).toHaveAttribute('href', '/request');
  expect(sofia.errors).toEqual([]);
  await sofia.close();
});
