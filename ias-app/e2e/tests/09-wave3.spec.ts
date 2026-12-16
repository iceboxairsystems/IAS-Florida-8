/**
 * Wave 3 rules, end to end: a canceled job comes back with its history (the
 * office and the customer both see "reopened"), a "quote on site" line is
 * refused until it has a price, a rejected sign-up learns it when it next signs
 * in, and the customer's preferred visit times travel as keys and come out in
 * the office's language.
 */
import { expect, test } from '@playwright/test';
import { customerActor, newActor, staffActor, staffApi } from '../support/actors';
import { one, query } from '../support/db';
import { CLIENT_URL, STAFF, TEAM_URL, now } from '../support/env';
import { sendEstimate } from '../support/flows';
import { messageCount, waitForCode, waitForMessage } from '../support/messages';

test.describe.configure({ mode: 'serial' });

/** The customer who registered in 01-ideal-day. */
const SOFIA = { digits: '3055550177', phone: '+13055550177', name: 'Sofia Valdes' };

/** Midnight (Miami) of the local day `daysAhead` days from the shifted "today", plus `hour` o'clock. */
function miamiHour(daysAhead: number, hour: number): Date {
  const local = new Date(now().toLocaleString('en-US', { timeZone: 'America/New_York' }));
  local.setDate(local.getDate() + daysAhead);
  local.setHours(hour, 0, 0, 0);
  // Miami's offset at that moment (−5 h or −4 h): rebuild the instant from the wall clock.
  const guess = new Date(Date.UTC(local.getFullYear(), local.getMonth(), local.getDate(), local.getHours()));
  const asMiami = new Date(guess.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  return new Date(guess.getTime() + (guess.getTime() - asMiami.getTime()));
}

let jobId = '';
let jobNumber = '';

test('a. a canceled job is reopened with its number and history; the office and the customer both see it', async ({ browser }) => {
  const sofia = await one<{ customer_id: string; property_id: string }>(
    `SELECT c.id AS customer_id, p.id AS property_id FROM customers c JOIN properties p ON p.customer_id = c.id
      WHERE c.first_name = 'Sofia' AND c.last_name = 'Valdes' AND p.archived_at IS NULL LIMIT 1`,
  );
  const carlos = await one<{ id: string }>(`SELECT id FROM staff_users WHERE email = $1`, [STAFF.carlos.email]);
  // Tomorrow 10–12 with Carlos: a window still ahead, so reopening puts the visit back on the calendar.
  const api = await staffApi(browser, 'dispatcher');
  const start = miamiHour(1, 10);
  const created = await api.post('team/jobs', {
    data: {
      customerId: sofia.customer_id,
      propertyId: sofia.property_id,
      type: 'service_call',
      summary: 'Thermostat reads wrong',
      window: { start: start.toISOString(), end: new Date(start.getTime() + 7_200_000).toISOString() },
      technicianIds: [carlos.id],
      force: true,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  jobId = ((await created.json()) as { job: { id: string } }).job.id;
  await api.dispose();
  jobNumber = `J-${(await one<{ number: number }>(`SELECT number FROM jobs WHERE id = $1`, [jobId])).number}`;

  const dispatcher = await staffActor(browser, 'dispatcher');
  const page = dispatcher.page;
  await page.goto(`${TEAM_URL}/jobs/${jobId}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // Cancel it with a reason.
  await page.getByRole('button', { name: 'Cancel job' }).click();
  const cancel = page.getByRole('alertdialog');
  await expect(cancel).toContainText(`Cancel ${jobNumber}?`);
  await cancel.getByLabel('Reason').fill('Customer said they fixed it');
  await cancel.getByRole('button', { name: 'Cancel the job' }).click();
  await expect(page.getByText('Job canceled').first()).toBeVisible();
  expect((await one<{ status: string }>(`SELECT status FROM jobs WHERE id = $1`, [jobId])).status).toBe('canceled');
  await expect(page.getByText('Reason: Customer said they fixed it')).toBeVisible();

  // Reopen: the same job, back on the calendar, and the customer is told again.
  const since = messageCount();
  await page.getByRole('button', { name: 'Reopen job' }).click();
  const confirm = page.getByRole('dialog').filter({ hasText: `Reopen ${jobNumber}?` });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Reopen job' }).click();
  await expect(page.getByText('Job reopened').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reopen job' })).toHaveCount(0);
  const job = await one<{ status: string; canceled_at: string | null; cancel_reason: string | null; scheduled_start: string | null }>(
    `SELECT status, canceled_at, cancel_reason, scheduled_start FROM jobs WHERE id = $1`,
    [jobId],
  );
  expect(job).toMatchObject({ status: 'scheduled', canceled_at: null, cancel_reason: null });
  expect(job.scheduled_start).not.toBeNull();
  // A typed event in the history, with the old reason as its note.
  const events = await query<{ type: string; note: string | null }>(`SELECT type, note FROM job_events WHERE job_id = $1 AND type = 'reopened'`, [jobId]);
  expect(events).toEqual([{ type: 'reopened', note: 'Had been canceled: Customer said they fixed it' }]);
  await page.getByRole('tab', { name: /Timeline/ }).click();
  const timeline = page.getByRole('tabpanel');
  await expect(timeline.getByText('Job reopened', { exact: true })).toBeVisible();
  await expect(timeline.getByText('Had been canceled: Customer said they fixed it')).toBeVisible();
  await expect(timeline.getByText('Canceled', { exact: true }).first()).toBeVisible();
  await waitForMessage(SOFIA.phone, new RegExp(`your visit ${jobNumber} is scheduled`), since);
  expect(dispatcher.errors).toEqual([]);
  await dispatcher.close();

  // The customer's visit: upcoming again, and its updates say so (never the office's note).
  const customer = await customerActor(browser, SOFIA.digits, SOFIA.phone);
  await customer.page.goto(`${CLIENT_URL}/visits/${jobId}`);
  await expect(customer.page.getByText('Visit reopened')).toBeVisible();
  await expect(customer.page.getByText('Canceled', { exact: true }).first()).toBeVisible();
  await expect(customer.page.getByText('Customer said they fixed it')).toHaveCount(0);
  expect(customer.errors).toEqual([]);
  await customer.close();
});

test('b. a "quote on site" line cannot be sent until it has a price, in the API and on the screen', async ({ browser }) => {
  // The owner adds a quote-on-site item (price $0 in the list, decided at the home).
  const owner = await staffApi(browser, 'owner');
  const item = await owner.post('team/pricebook', {
    data: { code: 'QOS-E2E', name: 'Compressor replacement (quote on site)', category: 'repair', unit: 'each', unitPriceCents: 0, taxable: true },
  });
  expect(item.status(), await item.text()).toBe(201);
  const itemId = ((await item.json()) as { id: string }).id;
  await owner.dispose();

  // The office drafts an estimate on Sofia's job with that item, still at $0.
  const api = await staffApi(browser, 'dispatcher');
  const created = await api.post('team/estimates', { data: { jobId, title: 'Compressor options' } });
  expect(created.status(), await created.text()).toBe(201);
  const estimate = (await created.json()) as { id: string; options: { id: string }[] };
  const line = await api.post(`team/estimates/${estimate.id}/options/${estimate.options[0]!.id}/lines`, { data: { priceBookItemId: itemId } });
  expect(line.status(), await line.text()).toBe(201);
  // The API refuses to send it, with a code the apps understand.
  const refused = await api.post(`team/estimates/${estimate.id}/send`, { data: {} });
  expect(refused.status()).toBe(409);
  expect(await refused.json()).toMatchObject({ error: { code: 'unpriced_lines' } });
  await api.dispose();
  expect((await one<{ status: string }>(`SELECT status FROM estimates WHERE id = $1`, [estimate.id])).status).toBe('draft');

  const dispatcher = await staffActor(browser, 'dispatcher');
  const page = dispatcher.page;
  await page.goto(`${TEAM_URL}/estimates/${estimate.id}`);
  // The catalog hint never reaches the line; the line says it needs a price.
  // The line's button is named by its description (the badges follow it).
  const row = page.getByRole('button', { name: /^Compressor replacement\b/ });
  await expect(row).toBeVisible();
  await expect(page.getByText('(quote on site)')).toHaveCount(0);
  await expect(page.getByText('Needs a price')).toBeVisible();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const send = page.getByRole('dialog');
  await expect(send.getByText(/Price the quote-on-site items first/)).toBeVisible();
  await expect(send.getByRole('button', { name: 'Send estimate' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(send).toHaveCount(0);

  // Price it on the spot, then it goes out.
  await row.click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Edit line')).toBeVisible();
  await sheet.getByLabel('Unit price').fill('1450');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Needs a price')).toHaveCount(0);
  await expect(page.getByText('$1,450.00').first()).toBeVisible();
  await sendEstimate(page);
  const sent = await one<{ status: string; unit_price_cents: number; description: string }>(
    `SELECT e.status, l.unit_price_cents, l.description FROM estimates e
       JOIN estimate_options o ON o.estimate_id = e.id JOIN estimate_lines l ON l.option_id = o.id WHERE e.id = $1`,
    [estimate.id],
  );
  expect(sent).toEqual({ status: 'sent', unit_price_cents: 145_000, description: 'Compressor replacement' });
  expect(dispatcher.errors).toEqual([]);
  await dispatcher.close();
});

const STRANGER = { name: 'Pedro Falso', digits: '3055550199', phone: '+13055550199' };

test('c. a rejected sign-up gets one message with the reason and learns it again when signing in', async ({ browser }) => {
  const phone = await newActor(browser, { phone: true });
  const page = phone.page;
  await page.goto(`${CLIENT_URL}/register`);
  await page.getByLabel('Full name').fill(STRANGER.name);
  await page.getByLabel('Mobile phone').fill(STRANGER.digits);
  await page.getByLabel('Service address or company').fill('1 Nowhere St, Miami 33101');
  await page.getByRole('checkbox', { name: /I agree to the Terms of Service/ }).check();
  let since = messageCount();
  await page.getByRole('button', { name: /^(Create account|Create my account)$/ }).click();
  await page.getByLabel('6-digit code').fill(await waitForCode(STRANGER.phone, since));
  await expect(page.getByRole('heading', { name: 'We’re reviewing your account' })).toBeVisible();
  expect(phone.errors).toEqual([]);
  await phone.close();

  // The office: the phone was verified by the code, nobody matches, and the sign-up is rejected with a reason.
  const dispatcher = await staffActor(browser, 'dispatcher');
  const office = dispatcher.page;
  await office.goto(`${TEAM_URL}/registrations`);
  const card = office
    .getByRole('heading', { name: STRANGER.name, level: 2 })
    .locator('xpath=ancestor::*[.//button[normalize-space()="Approve"]][1]');
  await expect(card).toBeVisible();
  await expect(card.getByText('Phone verified')).toBeVisible();
  await expect(card.getByText('No existing customer matches this phone, email or name.')).toBeVisible();
  await card.getByRole('button', { name: 'Reject' }).click();
  const dialog = office.getByRole('alertdialog');
  await expect(dialog).toContainText(`Reject ${STRANGER.name}?`);
  await expect(dialog).toContainText('They get one text or email with this reason');
  since = messageCount();
  await dialog.getByLabel('Reason').fill('We have no record of this address');
  await dialog.getByRole('button', { name: 'Reject' }).click();
  await expect(office.getByText('Sign-up rejected')).toBeVisible();
  await expect(office.getByRole('heading', { name: STRANGER.name, level: 2 })).toHaveCount(0);
  expect((await one<{ status: string }>(`SELECT status FROM portal_users WHERE phone = $1`, [STRANGER.phone])).status).toBe('rejected');
  // One message, in the person's language, with the reason and the office phone.
  const message = await waitForMessage(STRANGER.phone, /couldn't open your account in the app: We have no record of this address/, since);
  expect(message.body).toContain('(786) 372-7744');
  const sent = await query<{ channel: string; status: string }>(`SELECT channel, status FROM notifications WHERE key = 'registration_rejected'`);
  expect(sent.filter((n) => n.channel === 'sms')).toHaveLength(1);
  expect(dispatcher.errors).toEqual([]);
  await dispatcher.close();

  // Signing in again: the code still arrives, and the answer is "we couldn't open your account", no session.
  const again = await newActor(browser, { phone: true });
  await again.page.goto(`${CLIENT_URL}/sign-in`);
  since = messageCount();
  await again.page.getByLabel('Mobile phone').fill(STRANGER.digits);
  await again.page.getByRole('button', { name: /^(Send my code|Sign in)$/ }).click();
  await again.page.getByLabel('6-digit code').fill(await waitForCode(STRANGER.phone, since));
  await expect(again.page.getByRole('heading', { name: 'We couldn’t open your account' })).toBeVisible();
  await expect(again.page.getByRole('link', { name: /Call the office/ })).toHaveAttribute('href', 'tel:+17863727744');
  const me = await again.page.request.get(`${CLIENT_URL}/api/v1/auth/me`, { headers: { 'X-Requested-With': 'ias-app', Origin: CLIENT_URL } });
  expect(me.status()).toBe(401);
  expect(again.errors).toEqual([]);
  await again.close();
});

test('d. preferred visit times travel as keys: chosen in Spanish, read by the office in English', async ({ browser }) => {
  // Sofia, reading the app in Spanish, asks for a Saturday visit with a note.
  const customer = await customerActor(browser, SOFIA.digits, SOFIA.phone, { language: 'es' });
  const page = customer.page;
  await page.goto(`${CLIENT_URL}/request`);
  await page.getByRole('radio', { name: /^Reparación/ }).check();
  await page.getByLabel('¿Qué está pasando?').fill('El termostato marca mal la temperatura.');
  const saturday = page.getByRole('button', { name: 'Sábado' });
  await saturday.click();
  await expect(saturday).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('¿Algo más sobre el horario?').fill('después de las 2 de la tarde');
  await page.getByRole('button', { name: 'Enviar solicitud' }).click();
  await expect(page.getByRole('heading', { name: 'Solicitud enviada' })).toBeVisible();
  // Stored as the key plus the note, never as a translated sentence.
  const stored = await one<{ id: string; preferred_times: string }>(
    `SELECT id, preferred_times FROM service_requests WHERE description = 'El termostato marca mal la temperatura.'`,
  );
  expect(stored.preferred_times).toBe('saturday · después de las 2 de la tarde');
  // Her own list reads it back in Spanish.
  await page.goto(`${CLIENT_URL}/visits?tab=requests`);
  await expect(page.getByText(/Sábado · después de las 2 de la tarde/)).toBeVisible();
  expect(customer.errors).toEqual([]);
  await customer.close();

  // The office reads the same request in English.
  const dispatcher = await staffActor(browser, 'dispatcher');
  const office = dispatcher.page;
  await office.goto(`${TEAM_URL}/requests/${stored.id}`);
  await expect(office.getByText('Preferred times')).toBeVisible();
  await expect(office.getByText('Saturday · después de las 2 de la tarde')).toBeVisible();
  await expect(office.getByText(/\bsaturday\b/)).toHaveCount(0);
  await office.getByRole('link', { name: 'Schedule as a job' }).first().click();
  await expect(office.getByLabel('Details for the technician')).toHaveValue(/Preferred times: Saturday · después de las 2 de la tarde/);
  expect(dispatcher.errors).toEqual([]);
  await dispatcher.close();

  // Sofia's profile back to English for whoever comes next.
  const back = await customerActor(browser, SOFIA.digits, SOFIA.phone);
  await back.close();
});
