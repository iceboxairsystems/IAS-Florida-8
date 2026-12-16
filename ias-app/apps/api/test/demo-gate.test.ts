/**
 * Private hosted demo (docs/OPERATIONS.md section 3b, docs/SECURITY.md section 13):
 * the access gate in front of everything, the web app served next to the API, the
 * startup rules (gate code, demo password, derived keys) and the seeded password.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { staffUsers } from '../src/db/schema';
import { DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed';
import { DEMO_STAFF_IDENTITIES, demoGateSecretProblem, demoPasswordProblem, demoStartupProblems } from '../src/lib/demo-policy';
import { verifyPassword } from '../src/lib/password';
import {
  DEMO_GATE_COOKIE,
  DEMO_GATE_MAX_FAILURES,
  DEMO_GATE_TTL_MS,
  GateFailureLimiter,
  gateToken,
  safeNextPath,
  sameOriginPost,
  verifyGateToken,
} from '../src/plugins/demo-gate';
import { IMMUTABLE_CACHE, NO_STORE, REVALIDATE_CACHE, cspFromIndexHtml } from '../src/plugins/demo-static';
import { demoSeedPassword } from '../src/db/demo';
import { setupTestApp, testConfig, type TestContext } from './helpers';

const require = createRequire(import.meta.url);
const deriveKey = require('../../../infra/demo-derive-key.cjs') as {
  derive(seed: string, info: string): string;
  MIN_SEED_LENGTH: number;
};
const DERIVE_SCRIPT = path.resolve(import.meta.dirname, '../../../infra/demo-derive-key.cjs');

/** Test values only: the real ones live in the Render dashboard. */
const GATE_SECRET = 'gate-code-for-tests-2026';
const DEMO_PWD = 'orchid-lantern-river-42';
const APP_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'";

/** A fake Vite build: index.html with its CSP meta, one hashed asset, one plain file. */
function fakeBuild(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'ias-demo-dist-'));
  mkdirSync(path.join(dir, 'assets'));
  writeFileSync(
    path.join(dir, 'index.html'),
    `<!doctype html><html><head><meta charset="utf-8" /><meta\n  http-equiv="Content-Security-Policy"\n  content="${APP_CSP}"\n/><title>IAS Team</title></head><body><div id="root"></div></body></html>`,
  );
  writeFileSync(path.join(dir, 'assets', 'index-abc123.js'), 'console.log("app")');
  writeFileSync(path.join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  return dir;
}

const form = (fields: Record<string, string>) => new URLSearchParams(fields).toString();
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

describe('private hosted demo', () => {
  let t: TestContext;
  let dist: string;
  beforeAll(async () => {
    dist = fakeBuild();
    t = await setupTestApp({
      IAS_PREVIEW: 'true',
      DEMO_GATE_SECRET: GATE_SECRET,
      SEED_DEMO_PASSWORD: DEMO_PWD,
      MFA_ENFORCED: 'false',
      DEMO_SIGN_IN_WITHOUT_CODE: 'true',
      DEMO_SERVE_APP: 'team',
      DEMO_STATIC_DIR: dist,
      COOKIE_SECURE: 'true',
    });
  });
  afterAll(async () => t.close());

  const validCookie = () => ({ [DEMO_GATE_COOKIE]: gateToken(GATE_SECRET, Date.now() + DEMO_GATE_TTL_MS) });

  describe('the gate', () => {
    it('leaves the health checks open', async () => {
      expect((await t.app.inject({ method: 'GET', url: '/api/v1/health' })).statusCode).toBe(200);
      expect((await t.app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    });

    it('answers a page without the cookie with the self-contained bilingual gate page', async () => {
      const res = await t.app.inject({ method: 'GET', url: '/today?tab=open' });
      expect(res.statusCode).toBe(401);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['content-security-policy']).toContain("style-src 'unsafe-inline'");
      expect(res.headers['content-security-policy']).toContain("default-src 'none'");
      expect(res.body).toContain('<title>Private test · IAS Florida</title>');
      expect(res.body).toContain('Código de acceso');
      expect(res.body).toContain(`action="/__gate"`);
      expect(res.body).toContain('name="next" value="/today?tab=open"');
      // Self-contained: no external scripts, styles, fonts or images.
      expect(res.body).not.toMatch(/<script|<link|https?:\/\//);
      // Assets and the SPA fallback are gated too.
      expect((await t.app.inject({ method: 'GET', url: '/assets/index-abc123.js' })).statusCode).toBe(401);
      expect((await t.app.inject({ method: 'GET', url: '/' })).statusCode).toBe(401);
    });

    it('answers API requests without the cookie with 401 demo_gate_required, in the caller language', async () => {
      const res = await t.app.inject({ method: 'GET', url: '/api/v1/auth/me' });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ error: { code: 'demo_gate_required', message: 'This private demo needs its access code' } });
      const es = await t.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { 'accept-language': 'es' } });
      expect(es.json().error.message).toBe('Esta demo privada necesita su código de acceso');
      // Before any sign-in logic, for unknown API paths, and for file links.
      const login = await t.app.inject({ method: 'POST', url: '/api/v1/auth/staff/login', payload: { email: 'a@b.co', password: 'x' } });
      expect(login.json().error.code).toBe('demo_gate_required');
      expect((await t.app.inject({ method: 'GET', url: '/api/v1/nope' })).json().error.code).toBe('demo_gate_required');
      expect((await t.app.inject({ method: 'GET', url: '/api/v1/files/abc.def' })).json().error.code).toBe('demo_gate_required');
      // A non-GET to a page path is not a page either.
      expect((await t.app.inject({ method: 'POST', url: '/today', payload: {} })).json().error.code).toBe('demo_gate_required');
    });

    it('serves the gate page itself and refuses a wrong code with a generic error and no cookie', async () => {
      const page = await t.app.inject({ method: 'GET', url: '/__gate?next=/jobs' });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('name="next" value="/jobs"');
      const wrong = await t.app.inject({ method: 'POST', url: '/__gate', headers: FORM, payload: form({ code: 'not-the-code', next: '/jobs' }), remoteAddress: '198.51.100.7' });
      expect(wrong.statusCode).toBe(401);
      expect(wrong.headers['content-type']).toContain('text/html');
      expect(wrong.headers['set-cookie']).toBeUndefined();
      expect(wrong.body).toContain("That code didn't work");
      expect(wrong.body).toContain('Ese código no funcionó');
      expect(wrong.body).not.toContain(GATE_SECRET);
      const empty = await t.app.inject({ method: 'POST', url: '/__gate', headers: FORM, payload: form({ next: '/jobs' }), remoteAddress: '198.51.100.7' });
      expect(empty.statusCode).toBe(401);
    });

    it('sets the HttpOnly, Secure, SameSite=Lax, 7-day cookie on the right code and redirects to the requested path', async () => {
      const res = await t.app.inject({ method: 'POST', url: '/__gate', headers: FORM, payload: form({ code: GATE_SECRET, next: '/today?tab=open' }), remoteAddress: '198.51.100.8' });
      expect(res.statusCode).toBe(303);
      expect(res.headers.location).toBe('/today?tab=open');
      expect(res.headers['cache-control']).toBe('no-store');
      const cookie = res.cookies.find((c) => c.name === DEMO_GATE_COOKIE)!;
      expect(cookie).toBeDefined();
      expect(cookie.httpOnly).toBe(true);
      expect(cookie.secure).toBe(true);
      expect(cookie.sameSite).toBe('Lax');
      expect(cookie.path).toBe('/');
      expect(cookie.maxAge).toBe(7 * 24 * 60 * 60);
      expect(verifyGateToken(cookie.value, GATE_SECRET)).toBe(true);
      expect(verifyGateToken(cookie.value, 'another-secret-value')).toBe(false);
      // Surrounding spaces typed on a phone keyboard are forgiven; the code itself is not.
      const spaced = await t.app.inject({ method: 'POST', url: '/__gate', headers: FORM, payload: form({ code: ` ${GATE_SECRET} `, next: '/' }), remoteAddress: '198.51.100.8' });
      expect(spaced.statusCode).toBe(303);
      // JSON callers get JSON.
      const json = await t.app.inject({ method: 'POST', url: '/__gate', payload: { code: GATE_SECRET, next: '/jobs' }, remoteAddress: '198.51.100.8' });
      expect(json.statusCode).toBe(200);
      expect(json.json()).toEqual({ ok: true, next: '/jobs' });
    });

    it('never redirects off the site', async () => {
      for (const next of ['//evil.example/x', 'https://evil.example', '/\\evil.example', '/__gate', '/__gate/logout', '/api/v1/auth/me', '', 'today']) {
        expect(safeNextPath(next)).toBe('/');
      }
      expect(safeNextPath('/today?tab=open#x')).toBe('/today?tab=open#x');
      expect(safeNextPath('/jobs/123')).toBe('/jobs/123');
      const res = await t.app.inject({ method: 'POST', url: '/__gate', headers: FORM, payload: form({ code: GATE_SECRET, next: '//evil.example/x' }), remoteAddress: '198.51.100.9' });
      expect(res.statusCode).toBe(303);
      expect(res.headers.location).toBe('/');
    });

    it('refuses a code posted from another site', async () => {
      const res = await t.app.inject({
        method: 'POST',
        url: '/__gate',
        headers: { ...FORM, origin: 'https://evil.example', host: 'demo.example.com' },
        payload: form({ code: GATE_SECRET, next: '/' }),
        remoteAddress: '198.51.100.10',
      });
      expect(res.statusCode).toBe(403);
      expect(res.headers['set-cookie']).toBeUndefined();
      const same = await t.app.inject({
        method: 'POST',
        url: '/__gate',
        headers: { ...FORM, origin: 'https://demo.example.com', host: 'demo.example.com' },
        payload: form({ code: GATE_SECRET, next: '/' }),
        remoteAddress: '198.51.100.10',
      });
      expect(same.statusCode).toBe(303);
    });

    it('accepts the code from its own page whatever its Origin header says, and refuses other sites', () => {
      // Chrome posts the gate form with Sec-Fetch-Site: same-origin (and Origin: null under a strict referrer policy).
      expect(sameOriginPost({ origin: 'null', 'sec-fetch-site': 'same-origin' }, 'ias-demo-team.onrender.com')).toBe(true);
      expect(sameOriginPost({ origin: 'https://ias-demo-team.onrender.com', 'sec-fetch-site': 'same-origin' }, 'ias-demo-team.onrender.com')).toBe(true);
      expect(sameOriginPost({ 'sec-fetch-site': 'none' }, 'ias-demo-team.onrender.com')).toBe(true);
      expect(sameOriginPost({ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, 'ias-demo-team.onrender.com')).toBe(false);
      expect(sameOriginPost({ origin: 'https://ias-demo-client.onrender.com', 'sec-fetch-site': 'same-site' }, 'ias-demo-team.onrender.com')).toBe(false);
      // Without Sec-Fetch-Site: the Origin decides when present.
      expect(sameOriginPost({ origin: 'https://ias-demo-team.onrender.com' }, 'ias-demo-team.onrender.com')).toBe(true);
      expect(sameOriginPost({ origin: 'null' }, 'ias-demo-team.onrender.com')).toBe(false);
      expect(sameOriginPost({ origin: 'https://evil.example' }, 'ias-demo-team.onrender.com')).toBe(false);
      expect(sameOriginPost({}, 'ias-demo-team.onrender.com')).toBe(true);
    });

    it('limits wrong codes per IP: after 10 in 15 minutes even the right code waits', async () => {
      const ip = '203.0.113.42';
      for (let i = 0; i < DEMO_GATE_MAX_FAILURES; i++) {
        const res = await t.app.inject({ method: 'POST', url: '/__gate', headers: FORM, payload: form({ code: `wrong-${i}`, next: '/' }), remoteAddress: ip });
        expect(res.statusCode).toBe(401);
      }
      const blocked = await t.app.inject({ method: 'POST', url: '/__gate', headers: FORM, payload: form({ code: GATE_SECRET, next: '/' }), remoteAddress: ip });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.headers['set-cookie']).toBeUndefined();
      expect(blocked.body).toContain('Too many attempts');
      expect(blocked.body).toContain('Demasiados intentos');
      // Another connection is not affected.
      const other = await t.app.inject({ method: 'POST', url: '/__gate', headers: FORM, payload: form({ code: GATE_SECRET, next: '/' }), remoteAddress: '203.0.113.43' });
      expect(other.statusCode).toBe(303);
      // The window passes.
      const limiter = new GateFailureLimiter(2, 1000);
      limiter.fail('a', 0);
      limiter.fail('a', 1);
      expect(limiter.blocked('a', 2)).toBe(true);
      expect(limiter.blocked('a', 1001)).toBe(false);
      expect(limiter.blocked('b', 2)).toBe(false);
    });

    it('rejects expired, tampered and foreign tokens', () => {
      const expired = gateToken(GATE_SECRET, Date.now() - 1000);
      expect(verifyGateToken(expired, GATE_SECRET)).toBe(false);
      const valid = gateToken(GATE_SECRET, Date.now() + 60_000);
      expect(verifyGateToken(valid, GATE_SECRET)).toBe(true);
      expect(verifyGateToken(`${valid.slice(0, -1)}0`, GATE_SECRET)).toBe(false);
      expect(verifyGateToken(valid.replace(/^\d+/, String(Date.now() + 120_000)), GATE_SECRET)).toBe(false);
      expect(verifyGateToken(undefined, GATE_SECRET)).toBe(false);
      expect(verifyGateToken('garbage', GATE_SECRET)).toBe(false);
      expect(verifyGateToken('', GATE_SECRET)).toBe(false);
    });

    it('clears the cookie at /__gate/logout', async () => {
      const res = await t.app.inject({ method: 'GET', url: '/__gate/logout', cookies: validCookie() });
      expect(res.statusCode).toBe(303);
      expect(res.headers.location).toBe('/');
      const cookie = res.cookies.find((c) => c.name === DEMO_GATE_COOKIE)!;
      expect(cookie.value).toBe('');
      expect(cookie.expires!.getTime()).toBeLessThan(Date.now());
    });
  });

  describe('the web app next to the API', () => {
    it('serves index.html for app routes (never cached) with the build’s own Content-Security-Policy', async () => {
      for (const url of ['/', '/today', '/jobs/0c6c0a3e-7b7e-4e0e-9a0f-5a1e2d3c4b5a', '/field/jobs/x?tab=photos', '/index.html']) {
        const res = await t.app.inject({ method: 'GET', url, cookies: validCookie() });
        expect(res.statusCode, url).toBe(200);
        expect(res.headers['content-type']).toContain('text/html');
        expect(res.headers['cache-control']).toBe(NO_STORE);
        expect(res.headers['content-security-policy']).toBe(APP_CSP);
        expect(res.body).toContain('<div id="root"></div>');
      }
    });

    it('serves hashed assets as immutable and other files with revalidation', async () => {
      const asset = await t.app.inject({ method: 'GET', url: '/assets/index-abc123.js', cookies: validCookie() });
      expect(asset.statusCode).toBe(200);
      expect(asset.headers['content-type']).toContain('text/javascript');
      expect(asset.headers['cache-control']).toBe(IMMUTABLE_CACHE);
      expect(asset.body).toBe('console.log("app")');
      const icon = await t.app.inject({ method: 'GET', url: '/icon.svg', cookies: validCookie() });
      expect(icon.statusCode).toBe(200);
      expect(icon.headers['content-type']).toBe('image/svg+xml');
      expect(icon.headers['cache-control']).toBe(REVALIDATE_CACHE);
    });

    it('answers 404 for missing files, API paths and anything outside the build folder', async () => {
      const missing = await t.app.inject({ method: 'GET', url: '/missing.png', cookies: validCookie() });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().error.code).toBe('not_found');
      const api = await t.app.inject({ method: 'GET', url: '/api/v1/nope', cookies: validCookie() });
      expect(api.statusCode).toBe(404);
      expect(api.json().error.code).toBe('not_found');
      // Encoded slashes are not normalized by URL parsing and must stay out; encoded dot segments are
      // normalized by the URL parser (and by browsers) into a plain app route, which gets index.html.
      for (const url of ['/assets/..%2F..%2Fpackage.json', '/..%2Fpackage.json', '/assets/%2e%2e/%2e%2e/etc/passwd', '/%00']) {
        const res = await t.app.inject({ method: 'GET', url, cookies: validCookie() });
        expect([200, 400, 404], url).toContain(res.statusCode);
        expect(res.body, url).not.toContain('"name"');
        expect(res.body, url).not.toContain('root:');
        if (res.statusCode === 200) expect(res.body, url).toContain('<div id="root"></div>');
        else expect(res.json().error.code, url).toBe('not_found');
      }
      expect((await t.app.inject({ method: 'GET', url: '/assets/..%2F..%2Fpackage.json', cookies: validCookie() })).statusCode).toBe(404);
      // The API keeps working behind the gate.
      expect((await t.app.inject({ method: 'GET', url: '/api/v1/health', cookies: validCookie() })).statusCode).toBe(200);
      expect((await t.app.inject({ method: 'GET', url: '/api/v1/auth/me', cookies: validCookie() })).json().error.code).toBe('unauthorized');
    });

    it('reads the policy from the build', () => {
      expect(cspFromIndexHtml(`<meta http-equiv="Content-Security-Policy" content="default-src 'self'" />`)).toBe("default-src 'self'");
      expect(cspFromIndexHtml('<html></html>')).toBeNull();
    });

    it('refuses to start when the build is missing', async () => {
      await expect(
        setupTestApp({ IAS_PREVIEW: 'true', DEMO_GATE_SECRET: GATE_SECRET, SEED_DEMO_PASSWORD: DEMO_PWD, DEMO_SERVE_APP: 'client', DEMO_STATIC_DIR: '/nonexistent/ias-demo' }),
      ).rejects.toThrow(/no build found/);
    });
  });

  describe('the demo accounts', () => {
    it('are seeded with SEED_DEMO_PASSWORD instead of the documented development password', async () => {
      await t.reset();
      const result = await seed(t.db, { demo: true, password: DEMO_PWD, now: new Date('2026-12-16T16:00:00Z') });
      expect(result.demo).toBe('created');
      expect(result.credentials.every((c) => c.password === DEMO_PWD)).toBe(true);
      const [owner] = await t.db.select().from(staffUsers).where(eq(staffUsers.email, DEMO_OWNER_EMAIL));
      expect(await verifyPassword(owner!.passwordHash, DEMO_PWD)).toBe(true);
      expect(await verifyPassword(owner!.passwordHash, DEMO_PASSWORD)).toBe(false);
      // The identities the password policy is checked against are the seeded ones.
      const seeded = (await t.db.select({ role: staffUsers.role, name: staffUsers.name, email: staffUsers.email }).from(staffUsers)).sort((a, b) =>
        a.email.localeCompare(b.email),
      );
      expect(seeded).toEqual([...DEMO_STAFF_IDENTITIES].sort((a, b) => a.email.localeCompare(b.email)));
      await t.reset();
    });

    it('sign in with that password through the gate', async () => {
      await t.reset();
      await seed(t.db, { demo: true, password: DEMO_PWD });
      const headers = { 'x-requested-with': 'ias-app', origin: 'http://localhost:5174' };
      const gated = await t.app.inject({ method: 'POST', url: '/api/v1/auth/staff/login', headers, payload: { email: DEMO_OWNER_EMAIL, password: DEMO_PWD } });
      expect(gated.json().error.code).toBe('demo_gate_required');
      const res = await t.app.inject({ method: 'POST', url: '/api/v1/auth/staff/login', headers, cookies: validCookie(), payload: { email: DEMO_OWNER_EMAIL, password: DEMO_PWD } });
      expect(res.statusCode).toBe(200);
      expect(res.cookies.some((c) => c.name === 'ias_session')).toBe(true);
      const old = await t.app.inject({ method: 'POST', url: '/api/v1/auth/staff/login', headers, cookies: validCookie(), payload: { email: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD } });
      expect(old.statusCode).toBe(401);
      await t.reset();
    });
  });
});

describe('private hosted demo: startup rules', () => {
  const base = { IAS_PREVIEW: 'true', MFA_ENFORCED: 'false', DEMO_SIGN_IN_WITHOUT_CODE: 'true' };

  it('refuses to start without the gate code, or with a short one', () => {
    expect(() => testConfig({ ...base, SEED_DEMO_PASSWORD: DEMO_PWD })).toThrow(/DEMO_GATE_SECRET is missing/);
    expect(() => testConfig({ ...base, SEED_DEMO_PASSWORD: DEMO_PWD, DEMO_GATE_SECRET: 'short-code' })).toThrow(/DEMO_GATE_SECRET is too short/);
    expect(() => testConfig({ ...base, SEED_DEMO_PASSWORD: DEMO_PWD, DEMO_GATE_SECRET: '   ' })).toThrow(/DEMO_GATE_SECRET is missing/);
    expect(testConfig({ ...base, SEED_DEMO_PASSWORD: DEMO_PWD, DEMO_GATE_SECRET: GATE_SECRET }).DEMO_GATE_SECRET).toBe(GATE_SECRET);
  });

  it('starts with the gate code alone; the demo password is required and checked where the accounts are seeded', () => {
    // API and worker (both services) need only the gate code.
    expect(testConfig({ ...base, DEMO_GATE_SECRET: GATE_SECRET }).DEMO_GATE_SECRET).toBe(GATE_SECRET);
    expect(demoStartupProblems({})).toHaveLength(1);
    expect(demoStartupProblems({ DEMO_GATE_SECRET: GATE_SECRET })).toEqual([]);
    // migrate.js on the seeding service (demoSeedPassword) refuses a missing or weak password, naming what to avoid.
    const preview = { IAS_PREVIEW: 'true' };
    expect(() => demoSeedPassword(preview)).toThrow(/SEED_DEMO_PASSWORD is missing/);
    expect(() => demoSeedPassword({ ...preview, SEED_DEMO_PASSWORD: 'short' })).toThrow(/at least 12 characters/);
    // The documented development password is refused: it contains "demo", the demo people's domain.
    expect(() => demoSeedPassword({ ...preview, SEED_DEMO_PASSWORD: DEMO_PASSWORD })).toThrow(/name or email/);
    expect(() => demoSeedPassword({ ...preview, SEED_DEMO_PASSWORD: 'MikeJohnson2026!' })).toThrow(/name or email/);
    expect(() => demoSeedPassword({ ...preview, SEED_DEMO_PASSWORD: 'password12345678' })).toThrow(/too common/);
    expect(() => demoSeedPassword({ ...preview, SEED_DEMO_PASSWORD: '123456789012' })).toThrow(/too common/);
    let message = '';
    try {
      demoSeedPassword(preview);
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('Render dashboard');
    expect(demoSeedPassword({ ...preview, SEED_DEMO_PASSWORD: ` ${DEMO_PWD} ` })).toBe(DEMO_PWD);
    // Local development keeps its documented password when nothing is given.
    expect(demoSeedPassword({})).toBeUndefined();
    expect(demoGateSecretProblem(GATE_SECRET)).toBeNull();
    expect(demoPasswordProblem('correct horse battery staple')).toBeNull();
    expect(demoPasswordProblem('Luis Herrera owns this')).toMatch(/Luis Herrera/);
  });

  it('keeps database file storage for the hosted demo only', () => {
    expect(() => testConfig({ STORAGE_DRIVER: 'database' })).toThrow(/only for the private hosted demo/);
    expect(testConfig({ ...base, DEMO_GATE_SECRET: GATE_SECRET, STORAGE_DRIVER: 'database' }).STORAGE_DRIVER).toBe('database');
  });

  it('asks nothing of the demo variables outside the preview', () => {
    const config = testConfig({});
    expect(config.IAS_PREVIEW).toBe(false);
    expect(config.DEMO_GATE_SECRET).toBeUndefined();
    expect(config.SEED_DEMO_PASSWORD).toBeUndefined();
  });

  it('keeps the gate and the static app off outside the preview', async () => {
    const plain = await setupTestApp();
    try {
      expect((await plain.app.inject({ method: 'GET', url: '/__gate' })).statusCode).toBe(404);
      expect((await plain.app.inject({ method: 'GET', url: '/today' })).statusCode).toBe(404);
      expect((await plain.app.inject({ method: 'GET', url: '/api/v1/auth/me' })).json().error.code).toBe('unauthorized');
    } finally {
      await plain.close();
    }
  });
});

describe('private hosted demo: keys derived from DEMO_KEY_SEED', () => {
  /** What Render's generateValue produces: a long random string, not 32 bytes of base64. */
  const renderStyleSeed = 'kR7pQ2vX9mZ4bL8nW3cJ6hT1yF5gD0sA';

  it('derives two different 32-byte base64 keys that pass the API validation, deterministically', () => {
    const enc = deriveKey.derive(renderStyleSeed, 'IAS Florida demo v1: APP_ENCRYPTION_KEY');
    const mac = deriveKey.derive(renderStyleSeed, 'IAS Florida demo v1: APP_HMAC_KEY');
    expect(enc).not.toBe(mac);
    expect(Buffer.from(enc, 'base64')).toHaveLength(32);
    expect(Buffer.from(mac, 'base64')).toHaveLength(32);
    expect(deriveKey.derive(renderStyleSeed, 'IAS Florida demo v1: APP_ENCRYPTION_KEY')).toBe(enc);
    expect(deriveKey.derive(`${renderStyleSeed}x`, 'IAS Florida demo v1: APP_ENCRYPTION_KEY')).not.toBe(enc);
    const config = loadConfig({
      NODE_ENV: 'production',
      IAS_PREVIEW: 'true',
      DATABASE_URL: 'postgres://ias:secret@db.example.com:5432/ias',
      APP_ENCRYPTION_KEY: enc,
      APP_HMAC_KEY: mac,
      CORS_ORIGINS: 'https://ias-demo-team.example.com,https://ias-demo-client.example.com',
      PUBLIC_CLIENT_APP_URL: 'https://ias-demo-client.example.com',
      PUBLIC_TEAM_APP_URL: 'https://ias-demo-team.example.com',
      MFA_ENFORCED: 'false',
      DEMO_SIGN_IN_WITHOUT_CODE: 'true',
      DEMO_GATE_SECRET: GATE_SECRET,
      SEED_DEMO_PASSWORD: DEMO_PWD,
      COOKIE_SECURE: 'true',
    });
    expect(config.APP_ENCRYPTION_KEY).toBe(enc);
    expect(config.COOKIE_SECURE).toBe(true);
  });

  it('refuses an empty or short seed, and reads the seed from the environment only', () => {
    expect(() => deriveKey.derive('', 'x')).toThrow(/DEMO_KEY_SEED is missing/);
    expect(() => deriveKey.derive('short-seed', 'x')).toThrow(/at least 16 characters/);
    expect(deriveKey.MIN_SEED_LENGTH).toBe(16);
    const out = execFileSync(process.execPath, [DERIVE_SCRIPT, 'IAS Florida demo v1: APP_HMAC_KEY'], {
      env: { PATH: process.env.PATH ?? '', DEMO_KEY_SEED: renderStyleSeed },
    }).toString();
    expect(out).toBe(deriveKey.derive(renderStyleSeed, 'IAS Florida demo v1: APP_HMAC_KEY'));
    expect(() => execFileSync(process.execPath, [DERIVE_SCRIPT, 'info'], { env: { PATH: process.env.PATH ?? '' }, stdio: 'pipe' })).toThrow(/DEMO_KEY_SEED is missing/);
  });
});
