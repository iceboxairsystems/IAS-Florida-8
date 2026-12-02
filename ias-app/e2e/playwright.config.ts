/**
 * End-to-end suite: the whole business flow across the API, the team app and
 * the client app, on a fresh database. Run from ias-app/: `npm run e2e`.
 * See e2e/global-setup.ts for what gets started.
 */
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '/opt/pw-browsers';

const here = import.meta.dirname;

export default defineConfig({
  testDir: path.join(here, 'tests'),
  outputDir: path.join(here, '.local/test-results'),
  globalSetup: path.join(here, 'global-setup.ts'),
  // The journeys share one database and build on each other (a customer registers, then requests a visit...).
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { outputFolder: path.join(here, '.local/report'), open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    locale: 'en-US',
    timezoneId: 'America/New_York',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // E2E_SLOWMO=<ms> slows every action down, for watchable walkthrough recordings.
    launchOptions: { slowMo: Number(process.env.E2E_SLOWMO ?? 0) },
  },
});
