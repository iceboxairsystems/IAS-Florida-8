/**
 * Serves one web app's production build next to the API, so the browser uses a single
 * origin for the app and its requests (private hosted demo; DEMO_SERVE_APP=team|client):
 *
 *   /assets/*            hashed Vite output, cached for a year (immutable)
 *   other existing files favicon, manifest, theme script...: revalidated on each use
 *   anything else        index.html (SPA fallback, never cached) unless it looks like a
 *                        file (has an extension) or is an API path (404 from the API)
 *
 * index.html is sent with its own Content-Security-Policy (the <meta> the build carries)
 * as a header too, replacing the API's `default-src 'none'`. The build lives in
 * apps/<app>/dist (DEMO_STATIC_DIR overrides); the server refuses to start without it.
 */
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { API_PREFIX } from '@ias/shared';
import { DEMO_GATE_PATH } from './demo-gate';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

export const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';
export const REVALIDATE_CACHE = 'no-cache';
export const NO_STORE = 'no-store';

/** The policy of the build's `<meta http-equiv="Content-Security-Policy">`, or null. */
export function cspFromIndexHtml(html: string): string | null {
  const match = /<meta\s+http-equiv=["']Content-Security-Policy["']\s+content=(["'])([\s\S]*?)\1/i.exec(html);
  return match?.[2]?.trim() || null;
}

/** Folder of the build to serve, from the configuration. */
export function staticRootFor(app: 'team' | 'client', override: string | undefined, cwd = process.cwd()): string {
  return path.resolve(cwd, override ?? path.join('apps', app, 'dist'));
}

/** A path that names a file (`/icon.svg`), as opposed to an app route (`/jobs/123`). */
const looksLikeFile = (pathname: string) => /\.[A-Za-z0-9]{1,12}$/.test(pathname.split('/').pop() ?? '');

export default fp(
  async (app) => {
    const { config } = app.deps;
    const which = config.DEMO_SERVE_APP;
    if (!which) return;
    const root = staticRootFor(which, config.DEMO_STATIC_DIR);
    const indexPath = path.join(root, 'index.html');
    if (!existsSync(indexPath)) {
      throw new Error(`DEMO_SERVE_APP=${which}: no build found at ${root} (index.html missing; build it with: npm run build -w @ias/${which})`);
    }
    const csp = cspFromIndexHtml(readFileSync(indexPath, 'utf8'));
    app.log.info({ app: which, root, csp: Boolean(csp) }, 'serving the web app next to the API');

    const sendIndex = (reply: FastifyReply) => {
      reply.header('cache-control', NO_STORE).header('content-type', CONTENT_TYPES['.html']!);
      if (csp) reply.header('content-security-policy', csp);
      else reply.removeHeader('content-security-policy');
      return reply.send(createReadStream(indexPath));
    };

    const serve = async (request: FastifyRequest, reply: FastifyReply) => {
      const rawPath = (request.raw.url ?? '/').split('?')[0] ?? '/';
      if (rawPath === API_PREFIX || rawPath.startsWith(`${API_PREFIX}/`) || rawPath.startsWith(DEMO_GATE_PATH)) return reply.callNotFound();
      let pathname: string;
      try {
        pathname = decodeURIComponent(rawPath);
      } catch {
        return reply.callNotFound();
      }
      // No "." or ".." segments: a build never needs them, and they are only ever probes.
      if (pathname.includes('\0') || pathname.split('/').some((segment) => segment === '.' || segment === '..')) return reply.callNotFound();
      if (pathname === '/' || pathname === '/index.html') return sendIndex(reply);

      const file = path.resolve(root, `.${path.posix.normalize(pathname)}`);
      if (file !== root && file.startsWith(root + path.sep)) {
        const info = await stat(file).catch(() => null);
        if (info?.isFile()) {
          const ext = path.extname(file).toLowerCase();
          reply.header('content-type', CONTENT_TYPES[ext] ?? 'application/octet-stream');
          reply.header('content-length', info.size);
          reply.header('cache-control', pathname.startsWith('/assets/') ? IMMUTABLE_CACHE : REVALIDATE_CACHE);
          return reply.send(createReadStream(file));
        }
      }
      if (looksLikeFile(pathname)) return reply.callNotFound();
      return sendIndex(reply);
    };

    app.get('/', serve);
    app.get('/*', serve);
  },
  { name: 'ias-demo-static' },
);
