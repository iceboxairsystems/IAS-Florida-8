import { expect, test } from '@playwright/test';
import { newActor } from '../support/actors';
import { CLIENT_URL, TEAM_URL, now } from '../support/env';

test('servers are up and the browser clock is shifted', async ({ browser }) => {
  const actor = await newActor(browser);
  await actor.page.goto(CLIENT_URL);
  const browserNow = await actor.page.evaluate(() => Date.now());
  expect(Math.abs(browserNow - now().getTime())).toBeLessThan(60_000);
  await actor.page.waitForTimeout(1500);
  const later = await actor.page.evaluate(() => Date.now());
  expect(later - browserNow).toBeGreaterThan(1000);
  await actor.page.goto(TEAM_URL);
  await expect(actor.page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await actor.close();
});
