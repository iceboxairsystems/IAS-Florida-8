import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** Origin of a URL ("https://api.iasflorida.com"), or null when empty/invalid. */
function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Content-Security-Policy for the built app. Only our own files, the API and
 * Stripe (payments) may load or be contacted. Development skips it because
 * Vite's dev server needs inline scripts and a WebSocket for hot reload.
 */
export function contentSecurityPolicy(apiUrl: string | undefined): string {
  const api = originOf(apiUrl);
  const stripe = ['https://js.stripe.com', 'https://api.stripe.com', 'https://hooks.stripe.com'];
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", 'https://js.stripe.com'],
    'style-src': ["'self'", "'unsafe-inline'"],
    // Photos: the API (/api/v1/files/<token> links) and Cloudflare R2 presigned links (docs/MOBILE.md).
    'img-src': ["'self'", 'data:', 'blob:', ...(api ? [api] : []), 'https://*.r2.cloudflarestorage.com', 'https://*.stripe.com'],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", ...(api ? [api] : []), 'https://api.stripe.com', 'https://js.stripe.com'],
    'frame-src': ['https://js.stripe.com', 'https://hooks.stripe.com'],
    'media-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'", ...stripe],
    'manifest-src': ["'self'"],
    'worker-src': ["'self'", 'blob:'],
  };
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(' ')}`)
    .join('; ');
}

function cspPlugin(apiUrl: string | undefined): Plugin {
  return {
    name: 'ias-csp',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        const isBuild = !ctx.server;
        const meta = isBuild
          ? `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(apiUrl)}" />`
          : '';
        return html.replace('<!-- %IAS_CSP% (replaced at build time by vite.config.ts) -->', meta);
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  // This file's folder (apps/client), where .env files live.
  const root = decodeURIComponent(new URL('.', import.meta.url).pathname);
  const env = loadEnv(mode, root, 'VITE_');
  return {
    plugins: [react(), tailwindcss(), cspPlugin(env.VITE_API_URL)],
    server: {
      port: 5173,
      strictPort: true,
      // In development the API is proxied so the session cookie is same-origin.
      proxy: { '/api': { target: process.env.IAS_API_PROXY ?? 'http://127.0.0.1:4000', changeOrigin: false } },
    },
    preview: {
      port: 5173,
      proxy: { '/api': { target: process.env.IAS_API_PROXY ?? 'http://127.0.0.1:4000', changeOrigin: false } },
    },
    build: {
      target: 'es2022',
      sourcemap: true,
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        output: {
          // Framework code changes rarely: separate files stay cached between app releases.
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (/[\\/](react|react-dom|scheduler|react-router)[\\/]/.test(id)) return 'react';
            if (/[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/.test(id)) return 'motion';
            if (/[\\/]zod[\\/]/.test(id)) return 'zod';
            if (/[\\/]@tanstack[\\/]/.test(id)) return 'query';
            return undefined;
          },
        },
      },
    },
  };
});
