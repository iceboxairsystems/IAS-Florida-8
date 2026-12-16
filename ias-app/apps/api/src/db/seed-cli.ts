/**
 * Command line: loads the business defaults and the price book into DATABASE_URL, plus the demo
 * accounts and sample data with SEED_DEMO=true. Usage: npm run db:seed -w @ias/api
 * (the migrations must already be applied: npm run db:migrate).
 *
 * Runs on load and exports nothing; the seed itself lives in ./seed (library). See migrate.ts
 * for why command lines and libraries are kept in separate files.
 */
import { createDb } from './client';
import { loadDemoData } from './demo';
import { seed } from './seed';

async function main(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const url = env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const demo = ['true', '1'].includes(env.SEED_DEMO ?? '');
  const log = (line: string) => console.log(line);
  if (demo) {
    const result = await loadDemoData(url, { env, log });
    if (result.credentials.length) {
      console.log('\nDemo sign-in (development only; owner and dispatcher set up two-step verification at first sign-in unless MFA_ENFORCED=false):');
      // A password that came from the environment (SEED_DEMO_PASSWORD) is never echoed.
      const fromEnv = Boolean(env.SEED_DEMO_PASSWORD?.trim());
      for (const c of result.credentials) console.log(`  ${c.role.padEnd(11)} ${c.email.padEnd(32)} ${fromEnv ? '(SEED_DEMO_PASSWORD)' : c.password}`);
    }
    return;
  }
  const handle = createDb(url, { max: 2 });
  try {
    await seed(handle.db, { demo: false, nodeEnv: env.NODE_ENV, log });
  } finally {
    await handle.close();
  }
  console.log('\nCreate the first owner with: npm run create-owner -w @ias/api -- --email you@iasflorida.com --name "Your Name"');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
