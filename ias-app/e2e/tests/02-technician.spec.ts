/**
 * The technician's phone beyond the happy path: completing a job whose
 * estimate the customer never signed warns first, and the invoice then bills
 * only the visit (diagnostic fee + Saturday after-hours fee).
 */
import { expect, test } from '@playwright/test';
import { staffActor, staffApi } from '../support/actors';
import { feeSettings, picks, taxOn } from '../support/catalog';
import { one, query } from '../support/db';
import { TEAM_URL, now } from '../support/env';
import { fillEstimateOptions, sendEstimate } from '../support/flows';

test('completing a job with a sent but unsigned estimate warns that only the diagnostic is billed', async ({ browser }) => {
  // The office books a diagnostic visit for James Carter (no membership) with Carlos, starting within the hour.
  const customer = await one<{ customer_id: string; property_id: string }>(
    `SELECT c.id AS customer_id, p.id AS property_id FROM customers c JOIN properties p ON p.customer_id = c.id
      WHERE c.first_name = 'James' AND c.last_name = 'Carter' LIMIT 1`,
  );
  const carlos = await one<{ id: string }>(`SELECT id FROM staff_users WHERE email = 'carlos@demo.iasflorida.com'`);
  const office = await staffApi(browser, 'dispatcher');
  const start = new Date(Math.ceil(now().getTime() / 1_800_000) * 1_800_000 + 3_600_000);
  const created = await office.post('team/jobs', {
    data: {
      customerId: customer.customer_id,
      propertyId: customer.property_id,
      type: 'service_call',
      summary: 'Heat pump short cycling',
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
  await page.goto(`${TEAM_URL}/field/jobs/${jobId}`);
  await page.getByRole('button', { name: /Start job/ }).click();
  await expect(page.getByText('Job started')).toBeVisible();

  // The technician quotes a repair and sends it; the customer will decide later.
  await page.getByRole('tab', { name: /Estimate/ }).click();
  await page.getByRole('button', { name: 'Build estimate' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Title').fill('Reversing valve repair');
  await sheet.getByRole('switch', { name: /Start with 3 options/ }).uncheck();
  await sheet.getByRole('button', { name: 'Create estimate' }).click();
  await expect(page).toHaveURL(/\/estimates\/[0-9a-f-]{36}/);
  const book = await picks();
  await fillEstimateOptions(page, [[book.contactor.name, book.capacitorExtra.name]]);
  await sendEstimate(page);
  const estimate = await one<{ number: number }>(`SELECT number FROM estimates WHERE job_id = $1`, [jobId]);

  // Completing warns that only the diagnostic will be billed, and offers to let the customer sign first.
  await page.goto(`${TEAM_URL}/field/jobs/${jobId}`);
  await page.getByRole('button', { name: 'Complete job' }).click();
  const complete = page.getByRole('dialog');
  await expect(complete.getByText(`The customer hasn't signed E-${estimate.number}`)).toBeVisible();
  await expect(complete.getByText('the invoice will only include the diagnostic visit', { exact: false })).toBeVisible();
  await expect(complete.getByRole('link', { name: 'Let the customer sign first' })).toHaveAttribute('href', /\/estimates\/[0-9a-f-]{36}\/sign\?from=/);

  await complete.getByLabel(/Work summary/).fill('Diagnosed a sticking reversing valve. Quote left with the customer.');
  await complete.getByRole('button', { name: /^(Complete & create invoice|Complete the job)$/ }).click();
  await expect(page.getByText('Job completed')).toBeVisible();

  // The diagnostic fee + the Saturday after-hours fee, each taxed only if the settings say so.
  const fees = await feeSettings();
  const invoice = await one<{ id: string; tax_cents: number; total_cents: number }>(
    `SELECT id, tax_cents, total_cents FROM invoices WHERE job_id = $1`,
    [jobId],
  );
  const lines = await query<{ kind: string; amount_cents: number }>(`SELECT kind, amount_cents FROM invoice_lines WHERE invoice_id = $1`, [invoice.id]);
  expect(lines.map((l) => [l.kind, l.amount_cents]).sort()).toEqual([
    ['after_hours_fee', fees.afterHoursFeeCents],
    ['diagnostic_fee', fees.diagnosticFeeCents],
  ]);
  const tax = taxOn(
    [
      { cents: fees.diagnosticFeeCents, taxable: fees.diagnosticFeeTaxable },
      { cents: fees.afterHoursFeeCents, taxable: fees.afterHoursFeeTaxable },
    ],
    fees.salesTaxRateBps,
  );
  expect(invoice.tax_cents).toBe(tax);
  expect(invoice.total_cents).toBe(fees.diagnosticFeeCents + fees.afterHoursFeeCents + tax);
  expect(tech.errors).toEqual([]);
  await tech.close();
});
