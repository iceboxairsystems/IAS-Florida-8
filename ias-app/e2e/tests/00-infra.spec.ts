/** The run's world is in place: servers up, and the browser, the database and the tests agree on the (shifted) time. */
import { expect, test } from '@playwright/test';
import { newActor } from '../support/actors';
import { one } from '../support/db';
import { CLIENT_URL, TEAM_URL, now } from '../support/env';

test('servers are up and every clock shows the same Saturday morning', async ({ browser }) => {
  const actor = await newActor(browser);
  await actor.page.goto(CLIENT_URL);
  const browserNow = await actor.page.evaluate(() => Date.now());
  expect(Math.abs(browserNow - now().getTime())).toBeLessThan(60_000);
  // Time keeps flowing in the browser.
  await actor.page.waitForTimeout(1500);
  const later = await actor.page.evaluate(() => Date.now());
  expect(later - browserNow).toBeGreaterThan(1000);

  const db = await one<{ now: Date }>('SELECT now() AS now');
  expect(Math.abs(db.now.getTime() - now().getTime())).toBeLessThan(60_000);
  expect(now().toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'long' })).toBe('Saturday');

  await actor.page.goto(TEAM_URL);
  await expect(actor.page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(actor.errors).toEqual([]);
  await actor.close();
});
