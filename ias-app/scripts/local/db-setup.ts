/**
 * Database step of `npm run local`, run under tsx so it can use the API's own
 * code (apps/api/src). Prints one JSON object per line for the launcher:
 * `{"type":"log","text":...}` progress lines and a final `{"type":"result",...}`.
 *
 *   demo mode      --mode demo --database ias [--reset]
 *                  creates the database (drops it first with --reset), applies the
 *                  migrations and the integrity guards, seeds settings + price book
 *                  + demo data, and reports the demo sign-ins and customers.
 *   supabase mode  --mode supabase --check
 *                  connects to the production database and reports whether it is
 *                  reachable, has the schema and how many migrations are pending.
 *                  --apply-migrations applies them (same as a deploy does).
 *
 * Environment: DATABASE_URL (the database itself); ADMIN_DATABASE_URL (demo mode,
 * the `postgres` maintenance database on the same server).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { connectionSettings, createDb } from '../../apps/api/src/db/client';
import { migrationsFolder, runMigrations } from '../../apps/api/src/db/migrations';
import { seed } from '../../apps/api/src/db/seed';

type Mode = 'demo' | 'supabase';

interface PortalDemoUser {
  name: string;
  phone: string;
  status: string;
  customer: string | null;
}

const emit = (payload: Record<string, unknown>) =>
  process.stdout.write(`${JSON.stringify(payload)}\n`);
const log = (text: string) => emit({ type: 'log', text });

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    mode: { type: 'string', default: 'demo' },
    database: { type: 'string', default: 'ias' },
    reset: { type: 'boolean', default: false },
    check: { type: 'boolean', default: false },
    'apply-migrations': { type: 'boolean', default: false },
  },
  strict: true,
});
const mode = values.mode as Mode;
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');

/** Journal entries newer than the last applied migration (drizzle applies by folder timestamp). */
function pendingMigrations(lastAppliedMillis: number | null): number {
  const journal = JSON.parse(
    readFileSync(path.join(migrationsFolder(), 'meta', '_journal.json'), 'utf8'),
  ) as { entries: { when: number }[] };
  return journal.entries.filter(
    (entry) => lastAppliedMillis === null || entry.when > lastAppliedMillis,
  ).length;
}

function classify(error: unknown): { kind: string; message: string } {
  const err = error as { code?: string; message?: string; errno?: string } | undefined;
  const code = err?.code ?? '';
  const message = err?.message ?? String(error);
  if (
    code === '28P01' ||
    code === '28000' ||
    /password authentication failed|Tenant or user not found/i.test(message)
  )
    return { kind: 'auth', message };
  if (code === '3D000') return { kind: 'nodb', message };
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) return { kind: 'dns', message };
  if (
    ['ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNRESET'].includes(code) ||
    /timeout/i.test(message)
  )
    return { kind: 'unreachable', message };
  if (/certificate|self[- ]signed|TLS|SSL/i.test(message)) return { kind: 'tls', message };
  return { kind: 'other', message };
}

async function withClient<T>(
  connectionString: string,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const settings = connectionSettings(connectionString);
  const client = new pg.Client({
    connectionString: settings.connectionString,
    ...(settings.ssl !== undefined ? { ssl: settings.ssl } : {}),
    connectionTimeoutMillis: 15_000,
    statement_timeout: 20_000,
    application_name: 'ias-local-launcher',
  });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function demoDatabase(): Promise<void> {
  const adminUrl = process.env.ADMIN_DATABASE_URL;
  if (!adminUrl) throw new Error('ADMIN_DATABASE_URL is required in demo mode');
  const name = values.database;
  await withClient(adminUrl, async (admin) => {
    const ident = admin.escapeIdentifier(name);
    if (values.reset) {
      await admin.query(`DROP DATABASE IF EXISTS ${ident} WITH (FORCE)`);
      log('Database: previous data removed');
    }
    const exists = await admin.query('select 1 from pg_database where datname = $1', [name]);
    if (exists.rowCount) {
      log('Database: found');
    } else {
      await admin.query(`CREATE DATABASE ${ident}`);
      log('Database: created');
    }
  });

  const pending = await withClient(url, async (client) => {
    const table = await client.query<{ present: boolean }>(
      `select to_regclass('drizzle.__drizzle_migrations') is not null as present`,
    );
    if (!table.rows[0]?.present) return pendingMigrations(null);
    const last = await client.query<{ last: string | null }>(
      'select max(created_at)::text as last from drizzle.__drizzle_migrations',
    );
    return pendingMigrations(last.rows[0]?.last ? Number(last.rows[0].last) : null);
  });
  await runMigrations(url);
  log(pending ? `Migrations: ${pending} applied` : 'Migrations: up to date');

  const handle = createDb(url, { max: 2 });
  try {
    const result = await seed(handle.db, { demo: true, nodeEnv: 'development', log });
    const portal = await withClient(url, async (client) => {
      const rows = await client.query<PortalDemoUser>(
        `select pu.name, pu.phone, pu.status, c.display_name as customer
           from portal_users pu
           left join customers c on c.id = pu.customer_id
          where pu.deleted_at is null and pu.phone is not null and pu.status in ('active', 'pending')
          order by (pu.status = 'active') desc, pu.created_at
          limit 6`,
      );
      return rows.rows;
    });
    emit({
      type: 'result',
      ok: true,
      mode,
      demo: result.demo,
      settingsCreated: result.settingsCreated,
      credentials: result.credentials,
      portalUsers: portal,
    });
  } finally {
    await handle.close();
  }
}

async function supabaseDatabase(): Promise<void> {
  if (values['apply-migrations']) {
    await runMigrations(url);
    emit({ type: 'result', ok: true, mode, applied: true });
    return;
  }
  try {
    const report = await withClient(url, async (client) => {
      const table = await client.query<{ present: boolean }>(
        `select to_regclass('drizzle.__drizzle_migrations') is not null as present`,
      );
      const hasSchema = Boolean(table.rows[0]?.present);
      let pending = pendingMigrations(null);
      let owners = 0;
      if (hasSchema) {
        const last = await client.query<{ last: string | null }>(
          'select max(created_at)::text as last from drizzle.__drizzle_migrations',
        );
        pending = pendingMigrations(last.rows[0]?.last ? Number(last.rows[0].last) : null);
        const staff = await client.query<{ present: boolean }>(
          `select to_regclass('public.staff_users') is not null as present`,
        );
        if (staff.rows[0]?.present) {
          const count = await client.query<{ n: string }>(
            `select count(*)::text as n from staff_users where role = 'owner' and active`,
          );
          owners = Number(count.rows[0]?.n ?? 0);
        }
      }
      return { hasSchema, pending, owners };
    });
    emit({ type: 'result', ok: true, mode, ...report });
  } catch (error) {
    const problem = classify(error);
    emit({
      type: 'result',
      ok: false,
      mode,
      error: problem.kind,
      message: problem.message.slice(0, 300),
    });
    process.exitCode = 1;
  }
}

try {
  if (mode === 'supabase') await supabaseDatabase();
  else await demoDatabase();
} catch (error) {
  const problem = classify(error);
  emit({
    type: 'result',
    ok: false,
    mode,
    error: problem.kind,
    message: problem.message.slice(0, 500),
  });
  process.exitCode = 1;
}
