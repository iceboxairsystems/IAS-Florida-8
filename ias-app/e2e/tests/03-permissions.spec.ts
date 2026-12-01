/**
 * Who sees what (docs/ESPECIFICACION.md §4 #26): the dispatcher never sees
 * costs or the owner's areas, a technician only reaches their own jobs, and a
 * customer only their own records. Each check looks at the screen and at the
 * data the browser received.
 */
import { expect, test, type Page } from '@playwright/test';
import { customerActor, staffActor, staffApi } from '../support/actors';
import { one } from '../support/db';
import { CLIENT_URL, TEAM_URL } from '../support/env';

/** Collects the JSON bodies of API responses while `action` runs. */
async function apiBodies(page: Page, action: () => Promise<void>): Promise<string> {
  const bodies: string[] = [];
  const onResponse = async (response: { url(): string; text(): Promise<string> }) => {
    if (!response.url().includes('/api/v1/')) return;
    try {
      bodies.push(await response.text());
    } catch {
      /* body gone (navigation) */
    }
  };
  page.on('response', onResponse);
  await action();
  await page.waitForLoadState('networkidle');
  page.off('response', onResponse);
  return bodies.join('\n');
}

test('the dispatcher sees no costs, and no Reports, Team or Settings', async ({ browser }) => {
  const dispatcher = await staffActor(browser, 'dispatcher');
  const page = dispatcher.page;
  await page.goto(`${TEAM_URL}/today`);
  const nav = page.getByRole('navigation').first();
  await expect(nav.getByRole('link', { name: 'Customers' })).toBeVisible();
  for (const name of ['Reports', 'Team', 'Settings']) await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(0);

  for (const path of ['/reports', '/team', '/settings', '/settings/messages', '/settings/backups']) {
    await page.goto(`${TEAM_URL}${path}`);
    await expect(page.getByRole('heading', { name: "You don't have access to this page" })).toBeVisible();
  }

  // An invoice and an estimate with costs in the price book: no cost column, no margin, no cost in the data.
  const invoice = await one<{ id: string }>(`SELECT i.id FROM invoices i JOIN invoice_lines l ON l.invoice_id = i.id WHERE l.unit_cost_cents IS NOT NULL LIMIT 1`);
  const invoiceData = await apiBodies(page, async () => {
    await page.goto(`${TEAM_URL}/invoices/${invoice.id}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
  await expect(page.getByRole('columnheader', { name: 'Cost' })).toHaveCount(0);
  expect(invoiceData).not.toMatch(/"(unitCostCents|costCents|marginCents)":\s*\d/);

  const estimate = await one<{ id: string }>(`SELECT e.id FROM estimates e JOIN estimate_options o ON o.estimate_id = e.id JOIN estimate_lines l ON l.option_id = o.id WHERE l.unit_cost_cents IS NOT NULL LIMIT 1`);
  const estimateData = await apiBodies(page, async () => {
    await page.goto(`${TEAM_URL}/estimates/${estimate.id}`);
    await expect(page.getByRole('tablist', { name: 'Options' })).toBeVisible();
  });
  await expect(page.getByText('Margin')).toHaveCount(0);
  expect(estimateData).not.toMatch(/"(unitCostCents|costCents|marginCents)":\s*\d/);

  // The API agrees.
  const api = await staffApi(browser, 'dispatcher');
  expect((await api.get('team/reports/summary')).status()).toBe(403);
  expect((await api.get('team/notification-templates')).status()).toBe(403);
  await api.dispose();
  expect(dispatcher.errors).toEqual([]);
  await dispatcher.close();
});

test("a technician can't open another technician's job by its link", async ({ browser }) => {
  // J-1017 is Mike's (David Goldberg, Fort Lauderdale).
  const job = await one<{ id: string }>(`SELECT id FROM jobs WHERE number = 1017`);
  const carlos = await staffActor(browser, 'carlos', { phone: true });
  const page = carlos.page;
  const data = await apiBodies(page, async () => {
    await page.goto(`${TEAM_URL}/field/jobs/${job.id}`);
    await expect(page.getByRole('heading', { name: 'Job not found' })).toBeVisible();
  });
  await expect(page.getByText('Goldberg')).toHaveCount(0);
  await expect(page.getByText('Las Olas')).toHaveCount(0);
  expect(data).not.toContain('Goldberg');
  // The office screens are closed to technicians.
  await page.goto(`${TEAM_URL}/jobs/${job.id}`);
  await expect(page.getByRole('heading', { name: "You don't have access to this page" })).toBeVisible();
  await expect(page.getByText('Goldberg')).toHaveCount(0);
  expect(carlos.errors).toEqual([]);
  await carlos.close();
});

test("a customer can't open another customer's estimate by its link", async ({ browser }) => {
  // María Rodríguez (a demo customer with the app) tries an estimate of someone else.
  const other = await one<{ id: string; title: string }>(
    `SELECT e.id, e.title FROM estimates e JOIN customers c ON c.id = e.customer_id WHERE c.first_name <> 'María' AND e.status IN ('sent', 'approved') LIMIT 1`,
  );
  const maria = await customerActor(browser, '3055550110', '+13055550110');
  const page = maria.page;
  const data = await apiBodies(page, async () => {
    await page.goto(`${CLIENT_URL}/estimates/${other.id}`);
    // María reads the app in Spanish.
    await expect(page.getByText('No encontramos esto', { exact: false })).toBeVisible();
  });
  await expect(page.getByText(other.title)).toHaveCount(0);
  // Nothing to sign, and no pointless "try again" on a record that isn't hers.
  await expect(page.getByRole('button', { name: /Aprobar y firmar|Reintentar/ })).toHaveCount(0);
  expect(data).not.toContain(other.title);
  // Same for signing it directly.
  await page.goto(`${CLIENT_URL}/estimates/${other.id}/sign`);
  await expect(page.getByText(other.title)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Firmar y aprobar' })).toHaveCount(0);
  expect(maria.errors).toEqual([]);
  await maria.close();
});
