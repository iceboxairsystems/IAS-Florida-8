/**
 * The owner's tools: business settings that drive the automatic charges,
 * customer message texts, reports and spreadsheet exports, and the office
 * invoice screen on a phone.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { staffActor, staffApi } from '../support/actors';
import { one } from '../support/db';
import { TEAM_URL, now } from '../support/env';
import { messageCount, waitForMessage } from '../support/messages';

test.describe.configure({ mode: 'serial' });

const ASHLEY_PHONE = '+13055550115';
const CUSTOM_EN_ROUTE = 'is heading over now for';

test('a new after-hours fee and a new "on the way" text are used for the next visit; reports and exports work', async ({ browser }) => {
  const owner = await staffActor(browser, 'owner');
  const page = owner.page;

  // Settings: after-hours fee $175 → $195.
  await page.goto(`${TEAM_URL}/settings`);
  const fee = page.getByRole('textbox', { name: 'After-hours fee' });
  await expect(fee).toHaveValue(/175/);
  await fee.fill('195');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Settings saved')).toBeVisible();
  expect((await one<{ fee: number }>(`SELECT (values->>'afterHoursFeeCents')::int AS fee FROM business_settings WHERE id = 1`)).fee).toBe(19_500);

  // Messages: edit the English "technician on the way" text and preview it with sample values.
  await page.goto(`${TEAM_URL}/settings/messages?key=tech_en_route`);
  const body = page.getByRole('textbox', { name: 'Message' });
  await expect(body).toHaveValue(/on the way/);
  await body.fill(`{{companyName}}: {{technicianName}} ${CUSTOM_EN_ROUTE} {{jobNumber}}. Reply STOP to opt out.`);
  const preview = page.getByText('Preview', { exact: true }).locator('xpath=..');
  await expect(preview).toContainText(`IAS Florida:`);
  await expect(preview).toContainText(CUSTOM_EN_ROUTE);
  await expect(preview).not.toContainText('{{technicianName}}');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Message saved')).toBeVisible();

  // The next visit (Ashley Brooks, Saturday, Mike): the new text and the new fee.
  const ashley = await one<{ customer_id: string; property_id: string }>(
    `SELECT c.id AS customer_id, p.id AS property_id FROM customers c JOIN properties p ON p.customer_id = c.id WHERE c.first_name = 'Ashley' LIMIT 1`,
  );
  const mike = await one<{ id: string }>(`SELECT id FROM staff_users WHERE email = 'mike@demo.iasflorida.com'`);
  const api = await staffApi(browser, 'owner');
  const start = new Date(Math.ceil(now().getTime() / 1_800_000) * 1_800_000);
  const created = await api.post('team/jobs', {
    data: {
      customerId: ashley.customer_id,
      propertyId: ashley.property_id,
      type: 'maintenance',
      summary: 'Seasonal tune-up',
      diagnosticVisit: false,
      window: { start: start.toISOString(), end: new Date(start.getTime() + 7_200_000).toISOString() },
      technicianIds: [mike.id],
      force: true,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const jobId = ((await created.json()) as { job: { id: string } }).job.id;
  const since = messageCount();
  for (const [action, data] of [
    ['en-route', {}],
    ['start', {}],
    ['complete', { workSummary: 'Cleaned coils, checked charge and drain.' }],
  ] as const) {
    const res = await api.post(`team/jobs/${jobId}/${action}`, { data });
    expect(res.ok(), `${action}: ${await res.text()}`).toBe(true);
  }
  await api.dispose();
  // The customer sees the technician's first name.
  await waitForMessage(ASHLEY_PHONE, new RegExp(`IAS Florida: Mike ${CUSTOM_EN_ROUTE} J-\\d+\\. Reply STOP`), since);
  const invoice = await one<{ id: string; fees_cents: number }>(`SELECT id, fees_cents FROM invoices WHERE job_id = $1`, [jobId]);
  expect(invoice.fees_cents).toBe(19_500);

  // Reports and a CSV export.
  await page.goto(`${TEAM_URL}/reports`);
  await expect(page.getByText('Invoiced').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Spreadsheet exports' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Invoices', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^ias-invoices-.*\.csv$/);
  const csv = readFileSync((await file.path())!, 'utf8');
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  expect(header).toMatch(/,/);
  expect(rows.length).toBeGreaterThan(0);

  // The invoice on a phone: lines stacked, nothing wider than the screen.
  const phone = await staffActor(browser, 'owner', { phone: true });
  await phone.page.goto(`${TEAM_URL}/invoices/${invoice.id}`);
  const lines = phone.page.getByRole('list', { name: 'Invoice lines' });
  await expect(lines).toBeVisible();
  await expect(lines).toContainText('$195.00');
  await expect(phone.page.getByRole('table')).toBeHidden();
  expect(await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  expect(owner.errors).toEqual([]);
  expect(phone.errors).toEqual([]);
  await phone.close();
  await owner.close();
});
