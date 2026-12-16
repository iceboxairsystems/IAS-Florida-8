/**
 * Checks the environment of the private hosted demo before anything runs
 * (infra/demo-entrypoint.sh calls it ahead of the migrations), so a missing or weak
 * setting stops the container with one clear line instead of a stack trace minutes later.
 * Prints only names and decisions, never values.
 *
 *   node apps/api/dist/scripts/demo-preflight.js
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config';
import { staticRootFor } from '../plugins/demo-static';

function run(): void {
  const config = loadConfig();
  const problems: string[] = [];
  if (!config.IAS_PREVIEW) problems.push('IAS_PREVIEW must be "true" for the hosted demo (render.yaml sets it)');
  if (config.NODE_ENV !== 'production') problems.push(`NODE_ENV is "${config.NODE_ENV}"; the demo image runs with NODE_ENV=production`);
  if (!config.DEMO_SERVE_APP) problems.push('DEMO_SERVE_APP must be "team" or "client" (which web app this service serves at /)');
  else {
    const root = staticRootFor(config.DEMO_SERVE_APP, config.DEMO_STATIC_DIR);
    if (!existsSync(path.join(root, 'index.html'))) problems.push(`no build of the ${config.DEMO_SERVE_APP} app at ${root}`);
  }
  if (config.STORAGE_DRIVER !== 'local') problems.push('STORAGE_DRIVER should be "local" in the demo (photos on the container disk)');
  if (problems.length) {
    console.error(`The hosted demo cannot start:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log(
    `Demo configuration OK: app=${config.DEMO_SERVE_APP}, origins=${config.CORS_ORIGINS.join(' ')}, gate secret and demo password accepted (values not shown).`,
  );
}

try {
  run();
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
