/**
 * Shared settings of the e2e run: ports, database, file locations and the
 * shifted clock. The global setup fills the clock offset; tests read it from
 * the environment (Playwright passes the setup's process.env to the workers).
 */
import path from 'node:path';

export const E2E_ROOT = path.resolve(import.meta.dirname, '..');
export const APP_ROOT = path.resolve(E2E_ROOT, '..');
export const API_ROOT = path.join(APP_ROOT, 'apps/api');
export const RUN_DIR = path.join(E2E_ROOT, '.local');

export const PORTS = { api: 4100, client: 5273, team: 5274 } as const;
export const API_URL = `http://127.0.0.1:${PORTS.api}`;
export const CLIENT_URL = `http://127.0.0.1:${PORTS.client}`;
export const TEAM_URL = `http://127.0.0.1:${PORTS.team}`;

export const ADMIN_DATABASE_URL = process.env.E2E_ADMIN_DATABASE_URL ?? 'postgres://ias:ias_dev_password@127.0.0.1:54329/ias';
export const DATABASE_NAME = 'ias_e2e';
export const DATABASE_URL = (() => {
  const url = new URL(ADMIN_DATABASE_URL);
  url.pathname = `/${DATABASE_NAME}`;
  return url.toString();
})();

/** One JSON line per SMS / email / push "sent" by the console providers. */
export const MESSAGE_LOG = path.join(RUN_DIR, 'messages.jsonl');
export const API_LOG = path.join(RUN_DIR, 'api.log');
export const STORAGE_DIR = path.join(RUN_DIR, 'uploads');
export const PIDS_FILE = path.join(RUN_DIR, 'pids.json');

/** Demo staff from apps/api/src/db/seed.ts. */
export const DEMO_PASSWORD = 'IAS-Demo-Pass-2026';
export const STAFF = {
  owner: { email: 'owner@demo.iasflorida.com', name: 'Luis Herrera' },
  dispatcher: { email: 'dispatch@demo.iasflorida.com', name: 'Ana Morales' },
  carlos: { email: 'carlos@demo.iasflorida.com', name: 'Carlos Ruiz' },
  mike: { email: 'mike@demo.iasflorida.com', name: 'Mike Johnson' },
} as const;
export type StaffKey = keyof typeof STAFF;

export const TIME_ZONE = 'America/New_York';

/** Milliseconds added to the real clock by every process of the run (set by the global setup). */
export function clockOffsetMs(): number {
  const value = Number(process.env.E2E_CLOCK_OFFSET_MS ?? '0');
  return Number.isFinite(value) ? value : 0;
}

/** "Now" as the API and the apps see it. */
export function now(): Date {
  return new Date(Date.now() + clockOffsetMs());
}
