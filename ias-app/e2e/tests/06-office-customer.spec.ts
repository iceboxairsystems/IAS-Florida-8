/**
 * The office customer page: equipment can be deleted (or is retired when it
 * has history) and an address can be archived and restored.
 */
import { expect, test, type Page } from '@playwright/test';
import { staffActor } from '../support/actors';
import { one, query } from '../support/db';
import { TEAM_URL } from '../support/env';

/** The "Edit" button of an equipment card, found by the unit's name. */
const editUnit = (page: Page, name: string) =>
  page
    .getByRole('heading', { name, level: 3 })
    .locator('xpath=ancestor::*[.//button[normalize-space()="Edit"]][1]')
    .getByRole('button', { name: 'Edit' });

test('equipment is deleted or retired, and an address is archived and restored', async ({ browser }) => {
  const sofia = await one<{ id: string }>(`SELECT id FROM customers WHERE first_name = 'Sofia' AND last_name = 'Valdes'`);
  const dispatcher = await staffActor(browser, 'dispatcher');
  const page = dispatcher.page;
  await page.goto(`${TEAM_URL}/customers/${sofia.id}`);
  await page.getByRole('tab', { name: /Addresses & equipment/ }).click();
  const home = page.getByRole('region', { name: 'Home' });

  // A unit added by mistake (no history) is deleted.
  await home.getByRole('button', { name: 'Add equipment' }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: /^Name/ }).fill('Spare thermostat');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(home.getByRole('heading', { name: 'Spare thermostat' })).toBeVisible();
  await editUnit(page, 'Spare thermostat').click();
  let dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete equipment' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Delete Spare thermostat?');
  await dialog.getByRole('alert').getByRole('button', { name: 'Delete equipment' }).click();
  await expect(page.getByText('Equipment deleted')).toBeVisible();
  await expect(home.getByRole('heading', { name: 'Spare thermostat' })).toHaveCount(0);
  expect(await query(`SELECT id FROM equipment WHERE name = 'Spare thermostat'`)).toEqual([]);

  // The unit inspected this morning has findings and photos: it is kept as retired.
  await editUnit(page, 'Hallway air handler').click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete equipment' }).click();
  await dialog.getByRole('alert').getByRole('button', { name: 'Delete equipment' }).click();
  await expect(page.getByText('Equipment has history, so it was marked retired')).toBeVisible();
  expect((await one<{ status: string }>(`SELECT status FROM equipment WHERE name = 'Hallway air handler'`)).status).toBe('retired');

  // The address has visits, so it is archived (not deleted), then restored.
  await home.getByRole('button', { name: 'Archive address: Home' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('Archive Home?');
  await confirm.getByRole('button', { name: 'Archive address' }).click();
  await expect(page.getByText('Address archived')).toBeVisible();
  await expect(home).toHaveCount(0);
  const archived = page.getByRole('region', { name: 'Archived addresses' });
  await expect(archived).toContainText('8120 SW 72nd Ave');
  const property = await one<{ archived: boolean }>(`SELECT archived_at IS NOT NULL AS archived FROM properties WHERE customer_id = $1`, [sofia.id]);
  expect(property.archived).toBe(true);

  await archived.getByRole('button', { name: 'Restore: Home' }).click();
  await expect(page.getByText('Address restored')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Home' })).toBeVisible();
  await expect(archived).toHaveCount(0);
  expect((await one<{ archived: boolean }>(`SELECT archived_at IS NOT NULL AS archived FROM properties WHERE customer_id = $1`, [sofia.id])).archived).toBe(false);

  expect(dispatcher.errors).toEqual([]);
  await dispatcher.close();
});
