/**
 * Vite config for serving an app during the e2e run: the app's own config
 * (apps/<app>/vite.config.ts) with hot reload and file watching off, so edits
 * made while the suite runs can't reload a page in the middle of a test, and
 * its own dependency cache. The app is chosen with IAS_E2E_APP=team|client.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig, type UserConfig } from 'vite';
import clientConfig from '../apps/client/vite.config';
import teamConfig from '../apps/team/vite.config';

const app = process.env.IAS_E2E_APP === 'client' ? 'client' : 'team';
const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../apps', app);
const base = app === 'client' ? clientConfig : teamConfig;

export default defineConfig(async (env) => {
  const resolved: UserConfig = typeof base === 'function' ? await base(env) : await base;
  return mergeConfig(resolved, {
    root,
    envDir: root,
    cacheDir: path.join(root, 'node_modules/.vite-e2e'),
    server: { hmr: false, watch: null },
  } satisfies UserConfig);
});
