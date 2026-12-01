import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Fills the Content-Security-Policy placeholders in index.html:
 * - %IAS_API_ORIGIN%: the API origin for native builds (VITE_API_URL), allowed for fetch and images.
 * - %IAS_DEV_SCRIPT% / %IAS_DEV_CONNECT%: in development only, the React Refresh inline preamble and
 *   Vite's hot-reload websocket. Production builds get the strict policy.
 */
function contentSecurityPolicy(apiUrl: string): Plugin {
  let dev = false;
  let origin = '';
  try {
    origin = apiUrl ? new URL(apiUrl).origin : '';
  } catch {
    origin = '';
  }
  return {
    name: 'ias-csp',
    configResolved(config) {
      dev = config.command === 'serve';
    },
    transformIndexHtml(html) {
      return html
        .replaceAll('%IAS_API_ORIGIN%', origin ? ` ${origin}` : '')
        .replaceAll('%IAS_DEV_SCRIPT%', dev ? " 'unsafe-inline'" : '')
        .replaceAll('%IAS_DEV_CONNECT%', dev ? ' ws: wss:' : '');
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), 'VITE_');
  return {
    plugins: [react(), tailwindcss(), contentSecurityPolicy(env.VITE_API_URL ?? '')],
    server: {
      port: 5174,
      strictPort: true,
      // In development the API is proxied so the session cookie is same-origin.
      proxy: { '/api': { target: 'http://127.0.0.1:4000', changeOrigin: false } },
    },
    build: { target: 'es2022', sourcemap: true },
  };
});
