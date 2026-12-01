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
      proxy: { '/api': { target: process.env.IAS_API_PROXY ?? 'http://127.0.0.1:4000', changeOrigin: false } },
    },
    build: {
      target: 'es2022',
      sourcemap: true,
      rollupOptions: {
        output: {
          // Long-lived vendor chunks: app deploys don't invalidate them in the browser cache.
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
            if (id.includes('node_modules/react-router')) return 'router';
            if (id.includes('node_modules/@tanstack')) return 'query';
            if (id.includes('node_modules/motion') || id.includes('node_modules/framer-motion')) return 'motion';
            if (id.includes('node_modules/zod')) return 'zod';
            if (id.includes('node_modules/lucide-react')) return 'icons';
            if (id.includes('node_modules/@capacitor')) return 'capacitor';
            return undefined;
          },
        },
      },
    },
  };
});
