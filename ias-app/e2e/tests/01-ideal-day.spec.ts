/**
 * The client's "ideal day" (docs/ESPECIFICACION.md §12), end to end across the
 * client app, the team app and the API. The steps build on each other, so they
 * run in order and stop at the first failure.
 */
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { customerActor, newActor, signInCustomerUi, staffActor, type Actor } from '../support/actors';
import { CLIENT_URL, STAFF, TEAM_URL } from '../support/env';
import { one, query } from '../support/db';
import { escapeRegExp, feeSettings, money, moneyInput, picks, taxOn } from '../support/catalog';
import { drawSignature, fillEstimateOptions, openPdf, sendEstimate } from '../support/flows';
import { messageCount, waitForCode, waitForMessage } from '../support/messages';

test.describe.configure({ mode: 'serial' });

/** The new customer of the day. */
const CUSTOMER = {
  first: 'Sofia',
  last: 'Valdes',
  name: 'Sofia Valdes',
  phoneDigits: '3055550177',
  phone: '+13055550177',
  street: '8120 SW 72nd Ave',
  city: 'Miami',
  zip: '33143',
};

const REQUEST_TEXT = 'The AC runs but the air is warm since yesterday.';

let customerId = '';
let jobId = '';
let jobNumber = '';
let estimateId = '';
let invoiceId = '';
let invoiceTotalCents = 0;

async function expectNoErrors(actor: Actor) {
  expect(actor.errors, 'console errors / uncaught exceptions').toEqual([]);
}

test('a. a new customer registers, the office approves and links a new customer, the customer gets in', async ({ browser }) => {
  const customer = await newActor(browser, { phone: true });
  const page = customer.page;
  await page.goto(`${CLIENT_URL}/register`);
  await page.getByLabel('Full name').fill(CUSTOMER.name);
  await page.getByLabel('Mobile phone').fill(CUSTOMER.phoneDigits);
  await page.getByLabel('Service address or company').fill(`${CUSTOMER.street}, ${CUSTOMER.city} ${CUSTOMER.zip}`);
  await page.getByLabel('Text me about my visits and account').check();
  await page.getByRole('checkbox', { name: /I agree to the Terms of Service/ }).check();
  const since = messageCount();
  await page.getByRole('button', { name: /^(Create account|Create my account)$/ }).click();

  const code = await waitForCode(CUSTOMER.phone, since);
  await page.getByLabel('6-digit code').fill(code);
  await expect(page.getByRole('heading', { name: 'We’re reviewing your account' })).toBeVisible();

  // Consent is recorded with the account.
  const user = await one<{ status: string; sms_consent: boolean }>(`SELECT status, sms_consent FROM portal_users WHERE phone = $1`, [CUSTOMER.phone]);
  expect(user).toEqual({ status: 'pending', sms_consent: true });

  // The dispatcher sees the sign-up and links it to a brand-new customer.
  const dispatcher = await staffActor(browser, 'dispatcher');
  const office = dispatcher.page;
  await office.goto(`${TEAM_URL}/registrations`);
  const card = office
    .getByRole('heading', { name: CUSTOMER.name, level: 2 })
    .locator('xpath=ancestor::*[.//button[normalize-space()="Approve"]][1]');
  await expect(card).toBeVisible();
  await expect(card.getByText('Agreed to texts')).toBeVisible();
  await card.getByRole('radio', { name: /Create a new customer/ }).check();
  await expect(card.getByLabel('First name')).toHaveValue(CUSTOMER.first);
  await expect(card.getByLabel('Last name')).toHaveValue(CUSTOMER.last);
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(office.getByText(`${CUSTOMER.name} approved`)).toBeVisible();
  await expect(office.getByRole('heading', { name: CUSTOMER.name, level: 2 })).toHaveCount(0);

  const linked = await one<{ customer_id: string; status: string }>(`SELECT customer_id, status FROM portal_users WHERE phone = $1`, [CUSTOMER.phone]);
  expect(linked.status).toBe('active');
  customerId = linked.customer_id;

  // The customer is told, then signs in again and lands on Home.
  await waitForMessage(CUSTOMER.phone, /Your account is ready/);
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByRole('heading', { name: 'Good morning, Sofia' })).toBeVisible();

  // A fresh sign-in with a new code also lands on Home.
  await page.goto(`${CLIENT_URL}/account`);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/(welcome|sign-in)/);
  await signInCustomerUi(page, CUSTOMER.phoneDigits, CUSTOMER.phone);
  await expect(page.getByRole('heading', { name: 'Good morning, Sofia' })).toBeVisible();
  await expect(page.getByText('No visits scheduled')).toBeVisible();
  await expectNoErrors(customer);
  await expectNoErrors(dispatcher);
  await customer.close();
  await dispatcher.close();
});

async function addHomeAddress(page: Page) {
  await page.goto(`${CLIENT_URL}/my-home/new`);
  await page.getByLabel('Name for this place').fill('Home');
  await page.getByLabel('Street address').fill(CUSTOMER.street);
  await page.getByLabel('City').fill(CUSTOMER.city);
  await page.getByLabel('ZIP code').fill(CUSTOMER.zip);
  await page.getByRole('button', { name: 'Save address' }).click();
  await expect(page.getByText('Address added')).toBeVisible();
}

test('b. the customer requests a visit; the office schedules it for a technician and sees an overlap warning', async ({ browser }) => {
  const customer = await customerActor(browser, CUSTOMER.phoneDigits, CUSTOMER.phone);
  const page = customer.page;
  await expect(page.getByRole('heading', { name: 'Good morning, Sofia' })).toBeVisible();
  await addHomeAddress(page);

  await page.goto(`${CLIENT_URL}/request`);
  await page.getByRole('radio', { name: /^Repair/ }).check();
  await page.getByLabel('What’s happening?').fill(REQUEST_TEXT);
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByRole('heading', { name: 'Request sent' })).toBeVisible();

  // The office sees it on Today and schedules it from Requests.
  const dispatcher = await staffActor(browser, 'dispatcher');
  const office = dispatcher.page;
  await office.goto(`${TEAM_URL}/today`);
  const request = office.getByRole('link', { name: new RegExp(`${REQUEST_TEXT.slice(0, 20)}.*${CUSTOMER.name}`) });
  await expect(request).toBeVisible();
  await request.click();
  await expect(office).toHaveURL(/\/requests\/[0-9a-f-]{36}/);
  await office.getByRole('link', { name: 'Schedule as a job' }).first().click();
  await expect(office.getByText('From the customer’s request')).toBeVisible();
  await expect(office.getByRole('radio', { name: new RegExp(CUSTOMER.street) })).toBeChecked();
  await expect(office.getByLabel('Diagnostic visit')).toBeChecked();

  // 10 AM–12 PM with Mike overlaps the job he is on right now.
  await office.getByRole('radio', { name: /^10.*12/ }).check({ force: true });
  await office.getByRole('button', { name: STAFF.mike.name }).click();
  const overlap = office.getByRole('alert').filter({ hasText: 'Schedule overlap' });
  await expect(overlap).toBeVisible();
  await expect(overlap).toContainText('Mike Johnson');
  await expect(overlap).toContainText('J-1017');
  // Give it to Carlos instead: no overlap.
  await office.getByRole('button', { name: STAFF.mike.name }).click();
  await office.getByRole('button', { name: STAFF.carlos.name }).click();
  await expect(overlap).toHaveCount(0);
  const since = messageCount();
  await office.getByRole('button', { name: 'Create job' }).click();
  await expect(office.getByText(/Job J-\d+ created/)).toBeVisible();
  await expect(office).toHaveURL(/\/jobs\/[0-9a-f-]{36}/);
  jobId = /\/jobs\/([0-9a-f-]{36})/.exec(office.url())![1]!;
  const job = await one<{ number: number; status: string; diagnostic_visit: boolean; customer_id: string }>(
    `SELECT number, status, diagnostic_visit, customer_id FROM jobs WHERE id = $1`,
    [jobId],
  );
  expect(job).toMatchObject({ status: 'scheduled', diagnostic_visit: true, customer_id: customerId });
  const serviceRequest = await one<{ status: string; job_id: string }>(`SELECT status, job_id FROM service_requests WHERE customer_id = $1`, [customerId]);
  expect(serviceRequest).toEqual({ status: 'scheduled', job_id: jobId });
  jobNumber = `J-${job.number}`;

  // The customer is told in their language and sees the upcoming visit.
  await waitForMessage(CUSTOMER.phone, new RegExp(`your visit ${jobNumber} is scheduled`), since);
  await page.goto(CLIENT_URL);
  await expect(page.getByText('Your next visit is', { exact: false })).toBeVisible();
  await page.goto(`${CLIENT_URL}/visits`);
  await expect(page.getByText(REQUEST_TEXT).first()).toBeVisible();

  await expectNoErrors(customer);
  await expectNoErrors(dispatcher);
  await customer.close();
  await dispatcher.close();
});

const FIXTURE_JPEG = path.join(import.meta.dirname, '../fixtures/unit.jpg');

test('c. the technician works the job on a phone: en route, inspection, photo, estimate signed on site, invoice paid in cash', async ({ browser }) => {
  const tech = await staffActor(browser, 'carlos', { phone: true });
  const page = tech.page;
  await page.goto(`${TEAM_URL}/field`);
  await expect(page.getByRole('heading', { name: /Good morning, Carlos/ })).toBeVisible();
  await page.getByRole('link', { name: new RegExp(CUSTOMER.name) }).first().click();
  await expect(page).toHaveURL(new RegExp(`/field/jobs/${jobId}`));
  await expect(page.getByText(jobNumber).first()).toBeVisible();

  // On my way: the customer gets a text.
  let since = messageCount();
  await page.getByRole('button', { name: 'I’m on my way' }).or(page.getByRole('button', { name: "I'm on my way" })).click();
  await expect(page.getByText('On your way')).toBeVisible();
  await waitForMessage(CUSTOMER.phone, new RegExp(`Carlos.*on the way.*${jobNumber}`), since);
  // The outbox row: queued by the API, sent by the worker, linked to the job.
  const outbox = await query<{ channel: string; status: string }>(
    `SELECT channel, status FROM notifications WHERE key = 'tech_en_route' AND related_entity_id = $1`,
    [jobId],
  );
  expect(outbox).toContainEqual({ channel: 'sms', status: 'sent' });

  // Start (Saturday morning: after hours).
  await page.getByRole('button', { name: /Start job/ }).click();
  await expect(page.getByText('Job started')).toBeVisible();
  await expect(page.getByText('After hours').first()).toBeVisible();

  // Findings: add the unit, inspect it.
  await page.getByRole('tab', { name: /Findings/ }).click();
  await page.getByRole('button', { name: 'Add equipment' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Name the customer knows').fill('Hallway air handler');
  await sheet.getByLabel('Brand').fill('Carrier');
  await sheet.getByLabel('Model').fill('FB4CNP036');
  await sheet.getByRole('button', { name: 'Add equipment' }).click();
  await expect(page.getByText('Equipment added')).toBeVisible();
  await page.getByRole('link', { name: 'Inspect' }).first().click();
  await expect(page).toHaveURL(/\/inspect/);
  const firstItem = page.getByRole('radiogroup').first();
  await firstItem.getByRole('radio', { name: 'Repair' }).click();
  await page.getByRole('button', { name: 'Mark the rest OK' }).click();
  await page.getByLabel('Notes for the customer').fill('Run capacitor is swollen and weak. Replace it to restore cooling.');
  await page.getByRole('button', { name: 'Save inspection' }).click();
  await expect(page.getByText('Inspection saved')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/field/jobs/${jobId}`));

  // A photo of the unit.
  await page.getByRole('tab', { name: /Photos/ }).click();
  await page.locator('input[type="file"]').first().setInputFiles(FIXTURE_JPEG);
  await expect(page.getByRole('tab', { name: /Photos/ })).toContainText('1');
  await expect
    .poll(async () => (await one<{ n: number }>(`SELECT count(*)::int AS n FROM attachments WHERE job_id = $1 AND content_type LIKE 'image/%'`, [jobId])).n)
    .toBe(1);

  // Estimate with three options from the price list.
  await page.getByRole('tab', { name: /Estimate/ }).click();
  await page.getByRole('button', { name: 'Build estimate' }).click();
  const create = page.getByRole('dialog');
  await create.getByLabel('Title').fill('Cooling repair options');
  await create.getByRole('button', { name: 'Create estimate' }).click();
  await expect(page).toHaveURL(/\/estimates\/[0-9a-f-]{36}/);
  estimateId = /\/estimates\/([0-9a-f-]{36})/.exec(page.url())![1]!;

  // Three options from the price list (the Housecall Pro items, or the starter items when the export isn't on this machine).
  const book = await picks();
  await expect(page.getByRole('tablist', { name: 'Options' }).getByRole('tab')).toHaveCount(3);
  await fillEstimateOptions(page, [
    [book.capacitorService.name, book.capacitorExtra.name],
    [book.capacitorService.name, book.contactor.name, book.capacitorExtra.name],
    [book.blowerMotor.name, book.capacitorExtra.name],
  ]);

  // The customer signs the first option on the technician's phone.
  await page.getByRole('link', { name: 'Customer signs' }).or(page.getByRole('button', { name: 'Customer signs' })).first().click();
  await page.getByRole('radio', { name: /Good|Option 1/ }).first().check({ force: true });
  await page.getByRole('button', { name: /Continue · \$/ }).click();
  await page.getByLabel('Your full name').fill(CUSTOMER.name);
  await drawSignature(page);
  await page.getByRole('button', { name: 'Approve & sign' }).click();
  await expect(page.getByRole('heading', { name: 'Approved' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Signed and sealed')).toBeVisible();
  const sealed = await one<{ status: string; sealed: boolean; signed_via: string }>(
    `SELECT status, snapshot_sha256 IS NOT NULL AS sealed, signed_via FROM estimates WHERE id = $1`,
    [estimateId],
  );
  expect(sealed).toEqual({ status: 'approved', sealed: true, signed_via: 'technician_device' });
  await page.getByRole('button', { name: 'Back to the job' }).or(page.getByRole('link', { name: 'Back to the job' })).click();

  // Complete: the invoice is made with the automatic charges.
  since = messageCount();
  await page.getByRole('button', { name: 'Complete job' }).click();
  const complete = page.getByRole('dialog');
  await complete.getByLabel(/Work summary/).fill('Replaced the dual run capacitor. System cooling normally.');
  await complete.getByRole('button', { name: /^(Complete & create invoice|Complete the job)$/ }).click();
  await expect(page.getByText('Job completed')).toBeVisible();

  const invoice = await one<{ id: string; status: string; items_cents: number; tax_cents: number; total_cents: number }>(
    `SELECT id, status, items_cents, tax_cents, total_cents FROM invoices WHERE job_id = $1`,
    [jobId],
  );
  invoiceId = invoice.id;
  const lines = await query<{ kind: string; description: string; amount_cents: number; taxable: boolean }>(
    `SELECT kind, description, amount_cents, taxable FROM invoice_lines WHERE invoice_id = $1 ORDER BY sort_order`,
    [invoice.id],
  );
  // The approved option's two lines at list price + the Saturday after-hours fee; diagnostic waived (work approved and done).
  const fees = await feeSettings();
  const approved = [book.capacitorService, book.capacitorExtra];
  expect(lines.filter((l) => l.amount_cents !== 0).map((l) => [l.description, l.amount_cents, l.taxable])).toEqual(
    expect.arrayContaining([
      ...approved.map((item) => [item.name, item.unitPriceCents, item.taxable]),
      ['After-hours service', fees.afterHoursFeeCents, fees.afterHoursFeeTaxable],
    ]),
  );
  expect(lines.filter((l) => l.kind === 'after_hours_fee')).toHaveLength(1);
  expect(lines.some((l) => l.kind === 'diagnostic_fee' && l.amount_cents > 0)).toBe(false);
  const expectedTax = taxOn(
    [...approved.map((item) => ({ cents: item.unitPriceCents, taxable: item.taxable })), { cents: fees.afterHoursFeeCents, taxable: fees.afterHoursFeeTaxable }],
    fees.salesTaxRateBps,
  );
  expect(invoice.tax_cents).toBe(expectedTax);
  const total = approved.reduce((sum, item) => sum + item.unitPriceCents, 0) + fees.afterHoursFeeCents + expectedTax;
  expect(invoice.total_cents).toBe(total);
  invoiceTotalCents = total;
  await expect(page.getByText(money(total)).first()).toBeVisible();

  // Cash for the full balance.
  await page.getByRole('button', { name: 'Collect payment' }).click();
  const collect = page.getByRole('dialog');
  await collect.getByRole('radio', { name: 'Cash' }).or(collect.getByRole('button', { name: 'Cash' })).first().click();
  await expect(collect.getByLabel('Cash received')).toHaveValue(moneyInput(total));
  await collect.getByRole('button', { name: `Record ${money(total)} cash` }).click();
  await expect(page.getByText('Cash payment recorded')).toBeVisible();
  await collect.getByRole('button', { name: /Done|Close/ }).first().click();
  await expect(page.getByText('Paid in full').first()).toBeVisible();
  expect((await one<{ status: string }>(`SELECT status FROM invoices WHERE id = $1`, [invoiceId])).status).toBe('paid');
  await waitForMessage(CUSTOMER.phone, new RegExp(`receipt|recibo|\\${money(total)}`, 'i'), since);

  await expectNoErrors(tech);
  await tech.close();
});

test('d. the customer sees the finished visit with findings and photos, the sealed estimate and the paid bill with its PDF', async ({ browser }) => {
  const customer = await customerActor(browser, CUSTOMER.phoneDigits, CUSTOMER.phone);
  const page = customer.page;

  // The visit: what we did, what we found, the photo.
  await page.goto(`${CLIENT_URL}/visits?tab=past`);
  await page.getByRole('link', { name: new RegExp(REQUEST_TEXT.slice(0, 20)) }).first().click();
  await expect(page).toHaveURL(new RegExp(`/visits/${jobId}`));
  await expect(page.getByRole('heading', { name: 'What we did' })).toBeVisible();
  await expect(page.getByText('Replaced the dual run capacitor. System cooling normally.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What we found' })).toBeVisible();
  await expect(page.getByText('Run capacitor is swollen and weak', { exact: false })).toBeVisible();
  await expect(page.getByText('Hallway air handler').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Photos' })).toBeVisible();
  await expect(page.getByText('1 photo', { exact: true })).toBeVisible();
  const photo = page.getByRole('button', { name: 'Open photo 1 of 1' }).locator('img');
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  // Team-only data never reaches the customer.
  await expect(page.getByText('Team only')).toHaveCount(0);

  // The estimate signed on the technician's phone: read only and sealed.
  await page.goto(`${CLIENT_URL}/estimates/${estimateId}`);
  await expect(page.getByText('Approved and sealed')).toBeVisible();
  await expect(page.getByText('Signed on the technician’s device')).toBeVisible();
  await expect(page.getByText(`Signed by ${CUSTOMER.name}`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve and sign' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Decline estimate' })).toHaveCount(0);
  await openPdf(page);

  // The bill: paid, every charge explained, PDF.
  const book = await picks();
  const fees = await feeSettings();
  const total = money(invoiceTotalCents);
  await page.goto(`${CLIENT_URL}/billing?tab=bills`);
  await page.getByRole('link', { name: new RegExp(escapeRegExp(total)) }).first().click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoiceId}`));
  await expect(page.getByText(/Paid/).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /^Pay / })).toHaveCount(0);
  const lines = page.getByRole('region', { name: 'What you’re paying for' });
  await expect(lines).toContainText(book.capacitorService.name);
  await expect(lines).toContainText(book.capacitorExtra.name);
  await expect(lines).toContainText('After-hours service');
  await expect(lines).toContainText(money(fees.afterHoursFeeCents));
  await expect(lines).toContainText('No diagnostic charge: you approved the work and we completed it.');
  await expect(lines).toContainText(total);
  // Never a cost or a margin for the customer.
  await expect(lines).not.toContainText(/cost|margin/i);
  await openPdf(page);

  await expectNoErrors(customer);
  await customer.close();
});

/**
 * The office builds an estimate for the customer of the day and sends it.
 * Each entry of `options` is the list of price-book items of one option.
 */
async function officeSendsEstimate(page: Page, title: string, options: string[][]): Promise<string> {
  await page.goto(`${TEAM_URL}/estimates`);
  await page.getByRole('button', { name: 'New estimate' }).first().click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('combobox', { name: 'Customer' }).fill('Sofia');
  await page.getByRole('option', { name: new RegExp(CUSTOMER.name) }).click();
  await expect(sheet.getByLabel('Address')).toHaveValue(/[0-9a-f-]{36}/);
  await sheet.getByLabel('Title').fill(title);
  await sheet.getByRole('switch', { name: /Start with 3 options/ }).uncheck();
  await sheet.getByRole('button', { name: 'Create estimate' }).click();
  await expect(page).toHaveURL(/\/estimates\/[0-9a-f-]{36}/);
  const id = /\/estimates\/([0-9a-f-]{36})/.exec(page.url())![1]!;

  await fillEstimateOptions(page, options, true);
  await sendEstimate(page);
  return id;
}

test('e. the customer signs an estimate the office sent and declines another, from the client app', async ({ browser }) => {
  const dispatcher = await staffActor(browser, 'dispatcher');
  const office = dispatcher.page;
  const book = await picks();
  let since = messageCount();
  const toSign = await officeSendsEstimate(office, 'Thermostat upgrade', [[book.thermostat.name], [book.thermostat.name, book.filter.name]]);
  await waitForMessage(CUSTOMER.phone, /estimate|presupuesto/i, since);
  since = messageCount();
  const toDecline = await officeSendsEstimate(office, 'UV light for the air handler', [[book.uvLight.name]]);
  await waitForMessage(CUSTOMER.phone, /estimate|presupuesto/i, since);

  const customer = await customerActor(browser, CUSTOMER.phoneDigits, CUSTOMER.phone);
  const page = customer.page;
  await expect(page.getByText('2 estimates ready to review')).toBeVisible();

  // Sign the second option of the first estimate.
  await page.goto(`${CLIENT_URL}/estimates/${toSign}`);
  await expect(page.getByRole('heading', { name: 'Thermostat upgrade' })).toBeVisible();
  // Tap the option's card (its radio is visually hidden), near the top so the sticky action bar isn't in the way.
  const option2 = page.getByRole('radio', { name: /^Option 2/ });
  await page.locator('label', { has: option2 }).click({ position: { x: 40, y: 30 } });
  await expect(option2).toBeChecked();
  await page.getByRole('button', { name: 'Approve and sign' }).click();
  await expect(page).toHaveURL(/\/sign\?option=/);
  await page.getByLabel('Your full name').fill(CUSTOMER.name);
  await drawSignature(page);
  await page.getByRole('button', { name: 'Sign and approve' }).click();
  await expect(page.getByText('Approved and sealed')).toBeVisible();
  const signed = await one<{ status: string; signed_via: string; sealed: boolean; option_name: string }>(
    `SELECT e.status, e.signed_via, e.snapshot_sha256 IS NOT NULL AS sealed, o.name AS option_name
       FROM estimates e JOIN estimate_options o ON o.id = e.approved_option_id WHERE e.id = $1`,
    [toSign],
  );
  expect(signed).toMatchObject({ status: 'approved', sealed: true, option_name: 'Option 2' });

  // Decline the other one, with a reason.
  await page.goto(`${CLIENT_URL}/estimates/${toDecline}`);
  await page.getByRole('button', { name: 'Decline estimate' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Why? (optional)').fill('Not this year, thanks.');
  await dialog.getByRole('button', { name: 'Decline estimate' }).click();
  await expect(page.getByText('Estimate declined')).toBeVisible();
  await expect(page.getByText(/You declined this estimate/)).toBeVisible();
  expect((await one<{ status: string }>(`SELECT status FROM estimates WHERE id = $1`, [toDecline])).status).toBe('declined');

  // The office sees both outcomes.
  await office.goto(`${TEAM_URL}/estimates/${toSign}`);
  await expect(office.getByText('Signed and sealed')).toBeVisible();
  await expect(office.getByText('Signed in the customer app')).toBeVisible();
  await office.goto(`${TEAM_URL}/estimates/${toDecline}`);
  await expect(office.getByText('The customer declined this estimate')).toBeVisible();

  await expectNoErrors(customer);
  await expectNoErrors(dispatcher);
  await customer.close();
  await dispatcher.close();
});
