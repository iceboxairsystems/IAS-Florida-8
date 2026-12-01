/**
 * Helpers for the auth and team tests (not a test file itself).
 *
 * `client(t)` behaves like one device: it keeps the session cookie (web) or
 * bearer token (native) it receives, always calls from the same IP, and sends
 * the headers the real apps send.
 */
import { eq } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import type { StaffRole } from '@ias/shared';
import { staffUsers } from '../../db/schema';
import { hashPassword } from '../../lib/password';
import { totp, totpStep } from '../../lib/totp';
import type { TestContext } from '../../../test/helpers';

export const STRONG_PASSWORD = 'violet harbor lantern 58';

let ipCounter = 0;
/** A fresh client IP, so per-IP rate limits of one test don't affect another. */
export function nextIp(): string {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface TestClient {
  ip: string;
  platform: 'web' | 'ios' | 'android';
  cookie: string | undefined;
  token: string | undefined;
  request(
    method: Method,
    url: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<LightMyRequestResponse>;
  post(
    url: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<LightMyRequestResponse>;
  get(url: string, headers?: Record<string, string>): Promise<LightMyRequestResponse>;
  patch(
    url: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<LightMyRequestResponse>;
  del(url: string, headers?: Record<string, string>): Promise<LightMyRequestResponse>;
}

export function client(
  t: TestContext,
  options: { platform?: 'web' | 'ios' | 'android'; ip?: string; origin?: string } = {},
): TestClient {
  const platform = options.platform ?? 'web';
  const c: TestClient = {
    ip: options.ip ?? nextIp(),
    platform,
    cookie: undefined,
    token: undefined,
    async request(method, url, body, headers = {}) {
      const base: Record<string, string> = { 'x-requested-with': 'ias-app' };
      if (platform !== 'web') base['x-client-platform'] = platform;
      if (options.origin) base.origin = options.origin;
      if (c.token) base.authorization = `Bearer ${c.token}`;
      const res = await t.app.inject({
        method,
        url,
        headers: { ...base, ...headers },
        ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
        ...(c.cookie ? { cookies: { ias_session: c.cookie } } : {}),
        remoteAddress: c.ip,
      });
      const set = res.cookies.find((k) => k.name === 'ias_session');
      if (set)
        c.cookie =
          set.value && (!set.expires || set.expires.getTime() > Date.now()) ? set.value : undefined;
      if (res.headers['content-type']?.toString().includes('application/json')) {
        const json = res.json() as { token?: unknown };
        if (typeof json?.token === 'string') c.token = json.token;
      }
      return res;
    },
    post: (url, body, headers) => c.request('POST', url, body ?? {}, headers),
    get: (url, headers) => c.request('GET', url, undefined, headers),
    patch: (url, body, headers) => c.request('PATCH', url, body ?? {}, headers),
    del: (url, headers) => c.request('DELETE', url, undefined, headers),
  };
  return c;
}

/** A staff member who has accepted the invite (has a password). */
export async function staffWithPassword(
  t: TestContext,
  role: StaffRole,
  overrides: Partial<typeof staffUsers.$inferInsert> = {},
  password = STRONG_PASSWORD,
): Promise<{ id: string; email: string; password: string }> {
  const passwordHash = await hashPassword(password);
  const actor = await t.staff(role, { passwordHash, ...overrides });
  return { id: actor.id, email: actor.email, password };
}

export async function staffRow(t: TestContext, id: string) {
  const [row] = await t.db.select().from(staffUsers).where(eq(staffUsers.id, id));
  return row!;
}

/** Authenticator code for a specific step (deterministic, unlike "now" at a step boundary). */
export function codeForStep(secret: string, step: number): string {
  return totp(secret, step * 30_000);
}

export function currentStep(): number {
  return totpStep(Date.now());
}

/** Error body without the per-request id, to compare responses. */
export function errorShape(res: LightMyRequestResponse): unknown {
  const body = res.json() as { error?: { requestId?: string } };
  if (body.error) delete body.error.requestId;
  return { status: res.statusCode, body };
}
