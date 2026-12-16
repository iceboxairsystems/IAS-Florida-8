/**
 * Access barrier of the private hosted demo (IAS_PREVIEW=true only; docs/OPERATIONS.md
 * section 3b, docs/SECURITY.md section 13).
 *
 * Every request (app pages, assets, /api/v1/*, file links) needs a valid gate cookie,
 * except the health checks (/health, /api/v1/health) and the gate itself:
 *
 *   GET  /__gate          the gate page (small, self-contained, bilingual)
 *   POST /__gate          { code, next } from the page's form (or JSON); the right code
 *                         sets the cookie and redirects to `next` (a relative path)
 *   GET  /__gate/logout   clears the cookie
 *
 * Without the cookie, a GET of a page answers the gate page (401); API requests answer
 * `401 { error: { code: 'demo_gate_required' } }`, which makes the apps reload (the gate
 * page then shows on the same URL). The cookie is `<expiry>.<HMAC-SHA256(secret, expiry)>`,
 * HttpOnly, SameSite=Lax, Secure in production, 7 days. The code is compared in constant
 * time; wrong codes are limited per IP (10 per 15 minutes); the code never reaches the
 * logs. The secret comes from DEMO_GATE_SECRET only (config.ts refuses to start without it).
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { API_PREFIX } from '@ias/shared';
import { AppError } from '../lib/errors';

export const DEMO_GATE_COOKIE = 'ias_demo_gate';
export const DEMO_GATE_PATH = '/__gate';
export const DEMO_GATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Wrong codes per IP in the window before every attempt from that IP is refused. */
export const DEMO_GATE_MAX_FAILURES = 10;
export const DEMO_GATE_FAILURE_WINDOW_MS = 15 * 60 * 1000;
/** Paths that never need the cookie (Render's health check, the liveness probe). */
export const DEMO_GATE_EXEMPT_PATHS: readonly string[] = ['/health', `${API_PREFIX}/health`];

const GATE_REQUIRED_MESSAGE = 'This private demo needs its access code';

/** `<expiry ms>.<hmac hex>`: proves the code was entered, without storing anything. */
export function gateToken(secret: string, expiresAtMs: number): string {
  return `${expiresAtMs}.${createHmac('sha256', secret).update(String(expiresAtMs)).digest('hex')}`;
}

export function verifyGateToken(token: string | undefined, secret: string, nowMs = Date.now()): boolean {
  if (!token || token.length > 200) return false;
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const expiry = token.slice(0, dot);
  if (!/^\d{1,16}$/.test(expiry) || Number(expiry) <= nowMs) return false;
  const expected = Buffer.from(gateToken(secret, Number(expiry)).slice(dot + 1));
  const given = Buffer.from(token.slice(dot + 1));
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Constant-time comparison of the typed code with the secret (digests, so not even the length leaks). */
export function codeMatches(code: string, secret: string): boolean {
  const a = createHash('sha256').update(code).digest();
  const b = createHash('sha256').update(secret).digest();
  return timingSafeEqual(a, b);
}

/**
 * Where to go after the gate: only a relative path of this site (`/today?x=1`), never
 * another host (`//evil.example`), the gate itself or an API path.
 */
export function safeNextPath(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return '/';
  const pathname = value.split(/[?#]/)[0] ?? '/';
  if (pathname === DEMO_GATE_PATH || pathname.startsWith(`${DEMO_GATE_PATH}/`)) return '/';
  if (pathname === API_PREFIX || pathname.startsWith(`${API_PREFIX}/`)) return '/';
  return value;
}

/** Wrong codes per IP (memory, per instance; bounded). */
export class GateFailureLimiter {
  private readonly failures = new Map<string, { count: number; windowStart: number }>();

  constructor(
    private readonly max = DEMO_GATE_MAX_FAILURES,
    private readonly windowMs = DEMO_GATE_FAILURE_WINDOW_MS,
    private readonly maxEntries = 10_000,
  ) {}

  blocked(key: string, now = Date.now()): boolean {
    const entry = this.failures.get(key);
    if (!entry) return false;
    if (now - entry.windowStart >= this.windowMs) {
      this.failures.delete(key);
      return false;
    }
    return entry.count >= this.max;
  }

  fail(key: string, now = Date.now()): void {
    let entry = this.failures.get(key);
    if (!entry || now - entry.windowStart >= this.windowMs) entry = { count: 0, windowStart: now };
    entry.count += 1;
    this.failures.delete(key);
    this.failures.set(key, entry);
    if (this.failures.size > this.maxEntries) {
      const oldest = this.failures.keys().next().value;
      if (oldest !== undefined) this.failures.delete(oldest);
    }
  }
}

// ---------------------------------------------------------------------------
// The gate page: no external assets (no fonts, scripts or images), brand colors from
// packages/ui/src/styles/tokens.css, English and Spanish side by side.
// ---------------------------------------------------------------------------

export type GateNotice = 'wrong_code' | 'too_many' | null;

const GATE_COPY = {
  title: 'Private test · IAS Florida',
  eyebrow: 'IAS Florida · private test · prueba privada',
  heading: { en: 'Private test', es: 'Prueba privada' },
  intro: {
    en: 'This copy runs with fictitious data for a few invited people. Enter the access code you were given.',
    es: 'Esta copia funciona con datos ficticios para unas pocas personas invitadas. Escribe el código de acceso que te dieron.',
  },
  label: 'Access code · Código de acceso',
  button: 'Enter · Entrar',
  wrong: { en: "That code didn't work. Check it and try again.", es: 'Ese código no funcionó. Revísalo e inténtalo de nuevo.' },
  tooMany: {
    en: 'Too many attempts from this connection. Wait 15 minutes and try again.',
    es: 'Demasiados intentos desde esta conexión. Espera 15 minutos e inténtalo de nuevo.',
  },
  footer: { en: 'No real messages are sent and nothing is charged.', es: 'No se envían mensajes reales ni se cobra nada.' },
} as const;

const GATE_CSS = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;background:#050b14;color:#f3f7fc;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{width:100%;max-width:440px;background:#0a1929;border:1px solid rgb(148 186 226 / .12);border-radius:24px;padding:32px 28px;box-shadow:0 24px 60px rgb(2 6 12 / .5)}
.eyebrow{margin:0 0 14px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#fb923c}
h1{margin:0;font-size:30px;line-height:1.1;font-weight:600;letter-spacing:-.02em}
h1 span{display:block;color:#a3b3c6;font-size:22px;font-weight:500;margin-top:4px}
p{margin:14px 0 0;color:#a3b3c6;font-size:15px}
p.es{margin-top:6px}
label{display:block;margin:24px 0 8px;font-size:14px;font-weight:600}
input{width:100%;padding:14px 16px;border-radius:14px;border:1px solid #506a87;background:#0f2236;color:#f3f7fc;font:inherit;font-size:18px;letter-spacing:.04em}
input:focus{outline:2px solid #7dd3fc;outline-offset:2px;border-color:#7dd3fc}
button{width:100%;margin-top:16px;padding:14px 16px;border:0;border-radius:14px;background:linear-gradient(135deg,#fdba74 0%,#fb923c 42%,#f97316 100%);color:#1c0900;font:inherit;font-size:17px;font-weight:700;cursor:pointer}
button:hover{background:linear-gradient(135deg,#fed7aa 0%,#fdba74 30%,#fb923c 100%)}
.notice{margin:20px 0 0;padding:12px 14px;border-radius:14px;background:rgb(251 113 133 / .12);border:1px solid rgb(251 113 133 / .35);color:#fb7185;font-size:14px}
.notice p{margin:0;color:inherit;font-size:inherit}
.notice p+p{margin-top:4px}
footer{margin-top:24px;font-size:12px;color:#8a9bb1}
footer p{margin:0;font-size:inherit;color:inherit}
`;

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function renderGatePage(options: { next: string; notice: GateNotice }): string {
  const notice =
    options.notice === 'wrong_code'
      ? `<div class="notice" role="alert"><p>${GATE_COPY.wrong.en}</p><p lang="es">${GATE_COPY.wrong.es}</p></div>`
      : options.notice === 'too_many'
        ? `<div class="notice" role="alert"><p>${GATE_COPY.tooMany.en}</p><p lang="es">${GATE_COPY.tooMany.es}</p></div>`
        : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="same-origin">
<meta name="theme-color" content="#050b14">
<title>${GATE_COPY.title}</title>
<style>${GATE_CSS}</style>
</head>
<body>
<main>
<p class="eyebrow">${GATE_COPY.eyebrow}</p>
<h1>${GATE_COPY.heading.en}<span lang="es">${GATE_COPY.heading.es}</span></h1>
<p>${GATE_COPY.intro.en}</p>
<p class="es" lang="es">${GATE_COPY.intro.es}</p>
${notice}
<form method="post" action="${DEMO_GATE_PATH}" autocomplete="off">
<input type="hidden" name="next" value="${escapeHtml(options.next)}">
<label for="code">${GATE_COPY.label}</label>
<input id="code" name="code" type="password" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" required autofocus maxlength="200">
<button type="submit">${GATE_COPY.button}</button>
</form>
<footer><p>${GATE_COPY.footer.en}</p><p lang="es">${GATE_COPY.footer.es}</p></footer>
</main>
</body>
</html>
`;
}

const GATE_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

function sendGatePage(reply: FastifyReply, options: { status: number; next: string; notice: GateNotice }): FastifyReply {
  return reply
    .status(options.status)
    .header('content-type', 'text/html; charset=utf-8')
    .header('cache-control', 'no-store')
    .header('content-security-policy', GATE_PAGE_CSP)
    .header('x-robots-tag', 'noindex')
    .send(renderGatePage(options));
}

const pathOf = (url: string | undefined) => (url ?? '/').split('?')[0] ?? '/';
const isApiPath = (pathname: string) => pathname === API_PREFIX || pathname.startsWith(`${API_PREFIX}/`);
const isGatePath = (pathname: string) => pathname === DEMO_GATE_PATH || pathname.startsWith(`${DEMO_GATE_PATH}/`);

/**
 * True when the code was posted from this same site. Browsers say so in Sec-Fetch-Site; the
 * Origin header alone is not enough, because a page with a strict referrer policy posts with
 * `Origin: null`. Without Sec-Fetch-Site (older browsers, scripts) the Origin must match the
 * host when it is present.
 */
export function sameOriginPost(headers: { origin?: string | undefined; 'sec-fetch-site'?: string | string[] | undefined }, host: string): boolean {
  const site = headers['sec-fetch-site'];
  if (site !== undefined) return site === 'same-origin' || site === 'none';
  const origin = headers.origin;
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

const sameOrigin = (request: FastifyRequest) => sameOriginPost(request.headers, request.host);

export default fp(
  async (app) => {
    const { config } = app.deps;
    if (!config.IAS_PREVIEW) return;
    const secret = config.DEMO_GATE_SECRET;
    if (!secret) throw new Error('DEMO_GATE_SECRET is required when IAS_PREVIEW=true (config.ts should have refused to start)');
    const limiter = new GateFailureLimiter();

    app.addHook('onRequest', async (request, reply) => {
      const pathname = pathOf(request.raw.url);
      if (DEMO_GATE_EXEMPT_PATHS.includes(pathname) || isGatePath(pathname)) return;
      if (verifyGateToken(request.cookies?.[DEMO_GATE_COOKIE], secret)) return;
      if (isApiPath(pathname) || (request.method !== 'GET' && request.method !== 'HEAD')) {
        throw new AppError(401, 'demo_gate_required', GATE_REQUIRED_MESSAGE);
      }
      return sendGatePage(reply, { status: 401, next: safeNextPath(request.raw.url), notice: null });
    });

    // Own context: the form body parser exists for the gate only, never for the API.
    await app.register(async (gate) => {
      gate.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 4096 }, (_request, body, done) => {
        try {
          done(null, Object.fromEntries(new URLSearchParams(body as string)));
        } catch (err) {
          done(err as Error, undefined);
        }
      });

      gate.get(DEMO_GATE_PATH, async (request, reply) => {
        const next = safeNextPath((request.query as { next?: unknown } | undefined)?.next);
        return sendGatePage(reply, { status: 200, next, notice: null });
      });

      gate.get(`${DEMO_GATE_PATH}/logout`, async (_request, reply) => {
        reply.clearCookie(DEMO_GATE_COOKIE, { path: '/' });
        return reply.header('cache-control', 'no-store').redirect('/', 303);
      });

      // The gate has its own limit (wrong codes per IP); the global per-IP limiter would
      // otherwise count every asset of a page load against the same budget.
      gate.post(DEMO_GATE_PATH, { config: { rateLimit: false } }, async (request, reply) => {
        const body = (request.body ?? {}) as Record<string, unknown>;
        const form = (request.headers['content-type'] ?? '').includes('application/x-www-form-urlencoded');
        const next = safeNextPath(body.next);
        const answer = (status: number, notice: GateNotice) =>
          form
            ? sendGatePage(reply, { status, next, notice })
            : reply
                .status(status)
                .header('cache-control', 'no-store')
                .send({ error: { code: status === 429 ? 'rate_limited' : 'demo_gate_required', message: GATE_REQUIRED_MESSAGE } });
        if (!sameOrigin(request)) return answer(403, 'wrong_code');
        if (limiter.blocked(request.ip)) return answer(429, 'too_many');
        const code = typeof body.code === 'string' ? body.code.trim() : '';
        if (!code || !codeMatches(code, secret)) {
          limiter.fail(request.ip);
          request.log.warn({ ip: request.ip }, 'demo gate: wrong access code');
          return answer(401, 'wrong_code');
        }
        const expiresAt = Date.now() + DEMO_GATE_TTL_MS;
        reply.setCookie(DEMO_GATE_COOKIE, gateToken(secret, expiresAt), {
          path: '/',
          httpOnly: true,
          secure: config.COOKIE_SECURE,
          sameSite: 'lax',
          maxAge: Math.floor(DEMO_GATE_TTL_MS / 1000),
        });
        reply.header('cache-control', 'no-store');
        if (form) return reply.redirect(next, 303);
        return { ok: true, next };
      });
    });
  },
  { name: 'ias-demo-gate', dependencies: ['@fastify/cookie'] },
);
