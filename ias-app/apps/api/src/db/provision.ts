/**
 * Brings a database to production state in one idempotent command.
 *
 *   npm run db:provision -w @ias/api -- --via pg --owner "Name <email>"
 *   npm run db:provision -w @ias/api -- --via supabase --project <ref> --owner "Name <email>" [--owner ...]
 *
 * Steps (each printed as it runs, each safe to repeat):
 *   1. migrations  apps/api/drizzle/*.sql in journal order, recorded in drizzle.__drizzle_migrations exactly
 *                  as drizzle-orm's migrator does (same table, hash = sha256 of the file, created_at = the
 *                  journal's "when"), so a later `npm run db:migrate` is a no-op. One migration = one transaction.
 *   2. guards      src/db/sql/guards.sql (append-only audit log, sealed estimates, frozen invoice lines...).
 *   3. supabase    on a Supabase database: row level security on every public table (plus an event trigger that
 *                  turns it on for tables created later), no privileges for PUBLIC or the Data API roles (anon,
 *                  authenticated, service_role) on the schemas, tables, sequences and functions, now or by default,
 *                  leftover probe schemas dropped, the private storage buckets; and, through the Management API
 *                  (--via supabase), the Data API turned off and SSL enforcement turned on, with a report of the
 *                  network restrictions and the connection pooler.
 *   4. data        business settings defaults and the price book (the seed functions the modules export);
 *                  --refresh-pricebook also re-imports every Housecall Pro item from the export files (force).
 *   5. owners      --owner "Name <email>" (repeatable): active owner accounts (English by default) without a password plus a
 *                  single-use invite link (72 h) for each one that has not set a password yet.
 *   6. verify      tables, triggers, RLS, buckets, settings, price book, owners, recorded migrations and a
 *                  read-only smoke query. Exit code 1 when anything is missing.
 *
 * Transports:
 *   --via pg        node-postgres on DATABASE_URL (or --database-url), like the API itself.
 *   --via supabase  Supabase Management API over HTTPS (POST /v1/projects/<ref>/database/query), for machines
 *                   that cannot open TCP to Postgres. SUPABASE_ACCESS_TOKEN is sent as the bearer token when set
 *                   (leave it unset, or "proxy-injected", behind a proxy that adds it). Each request runs in its
 *                   own implicit transaction. Drizzle queries (the seed functions, owners) run through
 *                   drizzle-orm/pg-proxy with parameters inlined as SQL literals and rows read back as JSON.
 *                   Behind an HTTP(S) proxy, Node's fetch needs NODE_USE_ENV_PROXY=1.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { and, desc, eq, getTableName, gt, is, isNull } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { PgTable } from 'drizzle-orm/pg-core';
import { drizzle as drizzleProxy } from 'drizzle-orm/pg-proxy';
import { emailSchema, STAFF_ACCEPT_INVITE_PATH, type Language } from '@ias/shared';
import { DEFAULT_API_POOL_MAX, DEFAULT_WORKER_POOL_MAX } from '../config';
import { auditAuth, createActionToken } from '../modules/auth/common';
import { seedPriceBookFromHousecall, type HousecallSeedResult } from '../modules/pricebook/seed';
import { connectionSettings, createDb, schema, type Database } from './client';
import { guardsPath, migrationsFolder as defaultMigrationsFolder } from './migrations';
import { actionTokens, staffUsers } from './schema';
import { seed } from './seed';

export type Row = Record<string, unknown>;
export type Log = (line: string) => void;

/** How SQL reaches the database. */
export interface SqlTransport {
  readonly label: string;
  /** Several statements run as one unit (all or nothing); the rows of the last statement. */
  batch(sql: string): Promise<Row[]>;
  /** One statement with $1, $2... parameters. */
  query(sql: string, params?: unknown[]): Promise<Row[]>;
  /** Drizzle over the same transport, for the modules' seed functions. */
  readonly db: Database;
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------
// SQL literals (the Management API has no parameter binding)
// ---------------------------------------------------------------------------

export function literal(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'string') return `'${value.replace(/'/g, "''")}'`;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : `'${String(value)}'`;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (value instanceof Date) return `'${value.toISOString()}'`;
  if (value instanceof Uint8Array) return `'\\x${Buffer.from(value).toString('hex')}'::bytea`;
  if (Array.isArray(value)) return value.length ? `ARRAY[${value.map(literal).join(', ')}]` : `'{}'`;
  if (typeof value === 'object') return `'${JSON.stringify(value).replace(/'/g, "''")}'`;
  throw new Error(`Cannot inline a ${typeof value} parameter into SQL`);
}

/**
 * Replaces $1, $2... with literals. Drizzle numbers parameters consecutively and
 * keeps values out of the query text, so a placeholder never appears inside a
 * string literal of the SQL it generates.
 */
export function inlineParams(sql: string, params: unknown[]): string {
  let highest = 0;
  const out = sql.replace(/\$(\d+)/g, (_match, digits: string) => {
    const index = Number(digits);
    if (index < 1 || index > params.length) throw new Error(`SQL refers to $${index} but ${params.length} parameter(s) were given`);
    highest = Math.max(highest, index);
    return literal(params[index - 1]);
  });
  if (highest !== params.length) throw new Error(`SQL uses ${highest} parameter(s) but ${params.length} were given`);
  return out;
}

/**
 * Wraps a statement so every row comes back as a JSON array of values in column
 * order: positional, typed by Postgres' JSON output (timestamps as ISO 8601,
 * numbers as numbers) and safe with duplicate column names, which a JSON object
 * would collapse. Works for SELECT and for INSERT/UPDATE/DELETE ... RETURNING.
 */
export function wrapForArrays(sql: string): string {
  const inner = sql.trim().replace(/;+$/, '');
  return (
    `WITH "__ias_q" AS (${inner}) SELECT (SELECT json_agg(e.value ORDER BY e.ordinality) ` +
    `FROM json_each(row_to_json(q)) WITH ORDINALITY e) AS "row" FROM "__ias_q" q`
  );
}

/** Drizzle over any `query` function (drizzle-orm/pg-proxy), with the schema and casing the app uses. */
export function createProxyDb(query: (sql: string, params: unknown[]) => Promise<Row[]>): Database {
  const db = drizzleProxy(
    async (sql, params, method) => {
      if (method === 'all') {
        const rows = await query(wrapForArrays(sql), params);
        return { rows: rows.map((r) => r.row as unknown[]) };
      }
      const rows = await query(sql, params);
      // `db.execute()` resolves to this array; node-postgres callers read `.rows`, so offer both.
      Object.defineProperty(rows, 'rows', { value: rows, enumerable: false });
      Object.defineProperty(rows, 'rowCount', { value: rows.length, enumerable: false });
      return { rows };
    },
    { schema, casing: 'snake_case' },
  );
  // Each HTTP request is its own transaction, so a transaction block cannot span
  // requests: run the callback against the same connection-less database. The
  // steps that use this are idempotent, so an interrupted run is fixed by running again.
  Object.defineProperty(db, 'transaction', {
    value: (fn: (tx: unknown) => Promise<unknown>) => fn(db),
    configurable: true,
  });
  return db as unknown as Database;
}

// ---------------------------------------------------------------------------
// Transports
// ---------------------------------------------------------------------------

function describeUrl(url: string): string {
  const u = new URL(url);
  return `${u.hostname}${u.port ? `:${u.port}` : ''}${u.pathname}`;
}

export function createPgTransport(url: string): SqlTransport {
  // Migrations may build indexes on grown tables: no statement timeout (the API's own is 30 s).
  const handle = createDb(url, { max: 2, statementTimeoutMs: 0 });
  return {
    label: `postgres ${describeUrl(url)}`,
    db: handle.db,
    async batch(sqlText) {
      const client = await handle.pool.connect();
      try {
        await client.query('BEGIN');
        const result: unknown = await client.query(sqlText);
        await client.query('COMMIT');
        const last = (Array.isArray(result) ? result[result.length - 1] : result) as { rows?: Row[] } | undefined;
        return last?.rows ?? [];
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    async query(sqlText, params = []) {
      return (await handle.pool.query(sqlText, params)).rows as Row[];
    },
    close: () => handle.close(),
  };
}

export class ManagementApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ManagementApiError';
  }
}

export interface DataApiState {
  /** Schemas PostgREST exposes (`db_schema`), or null when the setting could not be read. */
  exposedSchemas: string[] | null;
  note: string;
}

export interface SslEnforcementState {
  /** True when the database refuses unencrypted connections; null when the setting could not be read. */
  enforced: boolean | null;
  note: string;
}

export interface NetworkRestrictionsState {
  /** True when any address may open a database connection (no restrictions); null when unknown. */
  openToAll: boolean | null;
  cidrs: string[];
  note: string;
}

export interface PoolerState {
  /** Supavisor server connections per user/database pair (`default_pool_size`); null = the compute tier's default (15 on Nano and Micro). */
  poolSize: number | null;
  maxClientConn: number | null;
  note: string;
}

/**
 * Project settings that only the Supabase Management API can read or change (not SQL).
 * GET /postgrest also returns the project's JWT secret: only `db_schema` is ever kept, and
 * errors on that route never quote the response.
 */
export interface ProjectSettingsApi {
  dataApi(): Promise<DataApiState>;
  /** Exposes exactly these schemas; an empty list turns the Data API off (what the dashboard toggle and the Supabase CLI do). */
  setDataApiSchemas(schemas: string[]): Promise<DataApiState>;
  sslEnforcement(): Promise<SslEnforcementState>;
  setSslEnforcement(enforced: boolean): Promise<SslEnforcementState>;
  networkRestrictions(): Promise<NetworkRestrictionsState>;
  pooler(): Promise<PoolerState>;
}

export interface SupabaseTransportOptions {
  projectRef: string;
  /** Personal access token. Omit (or set to "proxy-injected") when a proxy adds the Authorization header. */
  accessToken?: string | undefined;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  baseUrl?: string;
  /** Waits between retries of rate-limited (429) or failed (5xx) requests; injected in tests. */
  sleep?: (ms: number) => Promise<void>;
}

export interface SupabaseTransport extends SqlTransport, ProjectSettingsApi {
  readonly projectRef: string;
}

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
/** Supavisor's pool size when the project keeps the compute tier's default (Nano and Micro). */
export const DEFAULT_POOLER_POOL_SIZE = 15;
const OPEN_CIDRS = new Set(['0.0.0.0/0', '::/0']);

export function createSupabaseTransport(options: SupabaseTransportOptions): SupabaseTransport {
  if (!/^[a-z]{20}$/.test(options.projectRef)) throw new Error(`"${options.projectRef}" is not a Supabase project ref (20 lower-case letters)`);
  const base = `${(options.baseUrl ?? 'https://api.supabase.com').replace(/\/+$/, '')}/v1/projects/${options.projectRef}`;
  const doFetch = options.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const token = options.accessToken && options.accessToken !== 'proxy-injected' ? options.accessToken : null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
  /**
   * `sensitive`: the response may carry a secret or connection details, so a failure never quotes
   * the body (callers extract the one field they need from a successful response).
   */
  async function call(method: Method, route: string, body?: unknown, opts: { sensitive?: boolean } = {}): Promise<{ status: number; json: unknown }> {
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await doFetch(`${base}${route}`, {
          method,
          headers,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(180_000),
        });
      } catch (err) {
        if (attempt >= 4) throw new ManagementApiError(0, `Supabase Management API unreachable: ${(err as Error).message}`);
        await sleep(1000 * attempt);
        continue;
      }
      // Rate limits (the Management API allows about a request per second sustained) and transient
      // gateway errors: wait as told by Retry-After, else back off up to 20 s, for up to ~2 minutes.
      if (RETRY_STATUSES.has(res.status) && attempt < 10) {
        // Drain the body so the connection goes back to the pool instead of waiting for the GC.
        await res.text().catch(() => undefined);
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(60_000, retryAfter * 1000) : Math.min(20_000, 1000 * 2 ** (attempt - 1)));
        continue;
      }
      const text = await res.text();
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      if (!res.ok) {
        const message = (json as { message?: unknown } | null)?.message;
        const detail = opts.sensitive ? 'response not shown' : typeof message === 'string' ? message.trim() : text.slice(0, 500);
        throw new ManagementApiError(res.status, `Supabase Management API ${method} ${route} failed (HTTP ${res.status}): ${detail}`);
      }
      return { status: res.status, json };
    }
  }

  async function batch(sql: string): Promise<Row[]> {
    const { json } = await call('POST', '/database/query', { query: sql });
    if (Array.isArray(json)) return json as Row[];
    if (json && typeof json === 'object' && Array.isArray((json as { result?: unknown }).result)) return (json as { result: Row[] }).result;
    return [];
  }
  const query = (sql: string, params: unknown[] = []) => batch(params.length ? inlineParams(sql, params) : sql);
  const failed = (err: unknown) => (err as Error).message;

  /** Keeps `db_schema` only: the rest of a /postgrest response (JWT secret included) is dropped here. */
  function dataApiState(json: unknown, verb: string): DataApiState {
    const dbSchema = (json as { db_schema?: unknown } | null)?.db_schema;
    if (typeof dbSchema !== 'string') return { exposedSchemas: null, note: `Data API setting not readable (no db_schema in the ${verb} response)` };
    const schemas = dbSchema.split(',').map((x) => x.trim()).filter(Boolean);
    return { exposedSchemas: schemas, note: schemas.length ? `Data API enabled, exposed schemas: ${schemas.join(', ')}` : 'Data API off (no exposed schema)' };
  }
  function sslState(json: unknown): SslEnforcementState {
    const database = (json as { currentConfig?: { database?: unknown } } | null)?.currentConfig?.database;
    if (typeof database !== 'boolean') return { enforced: null, note: 'SSL enforcement setting not readable (no currentConfig.database in the response)' };
    return { enforced: database, note: database ? 'SSL enforced on database connections' : 'SSL NOT enforced on database connections (unencrypted connections accepted)' };
  }

  return {
    label: `supabase project ${options.projectRef} (Management API)`,
    projectRef: options.projectRef,
    batch,
    query,
    db: createProxyDb(query),
    async dataApi() {
      try {
        return dataApiState((await call('GET', '/postgrest', undefined, { sensitive: true })).json, 'GET');
      } catch (err) {
        return { exposedSchemas: null, note: `Data API setting not readable: ${failed(err)}` };
      }
    },
    async setDataApiSchemas(schemas) {
      return dataApiState((await call('PATCH', '/postgrest', { db_schema: schemas.join(', ') }, { sensitive: true })).json, 'PATCH');
    },
    async sslEnforcement() {
      try {
        return sslState((await call('GET', '/ssl-enforcement')).json);
      } catch (err) {
        return { enforced: null, note: `SSL enforcement setting not readable: ${failed(err)}` };
      }
    },
    async setSslEnforcement(enforced) {
      return sslState((await call('PUT', '/ssl-enforcement', { requestedConfig: { database: enforced } })).json);
    },
    async networkRestrictions() {
      try {
        const { json } = await call('GET', '/network-restrictions');
        const config = (json as { config?: { dbAllowedCidrs?: unknown; dbAllowedCidrsV6?: unknown } } | null)?.config;
        if (!config || typeof config !== 'object') return { openToAll: null, cidrs: [], note: 'network restrictions not readable (no config in the response)' };
        const cidrs = [config.dbAllowedCidrs, config.dbAllowedCidrsV6].flatMap((v) => (Array.isArray(v) ? v.map(String) : []));
        const openToAll = cidrs.some((c) => OPEN_CIDRS.has(c));
        return {
          openToAll,
          cidrs,
          note: openToAll ? 'database reachable from any IP address (no network restrictions)' : `database reachable only from ${cidrs.join(', ') || 'no address'}`,
        };
      } catch (err) {
        return { openToAll: null, cidrs: [], note: `network restrictions not readable: ${failed(err)}` };
      }
    },
    async pooler() {
      try {
        // The response also carries connection strings and the database host: sensitive, and only two numbers are kept.
        const { json } = await call('GET', '/config/database/pooler', undefined, { sensitive: true });
        const entries = (Array.isArray(json) ? json : [json]) as { database_type?: unknown; default_pool_size?: unknown; max_client_conn?: unknown }[];
        const primary = entries.find((e) => e?.database_type === 'PRIMARY') ?? entries[0];
        if (!primary) return { poolSize: null, maxClientConn: null, note: 'connection pooler settings not readable (empty response)' };
        const poolSize = typeof primary.default_pool_size === 'number' ? primary.default_pool_size : null;
        const maxClientConn = typeof primary.max_client_conn === 'number' ? primary.max_client_conn : null;
        return {
          poolSize,
          maxClientConn,
          note: `connection pooler: ${poolSize ?? `${DEFAULT_POOLER_POOL_SIZE} (compute default)`} server connections per user and database in session mode, ${maxClientConn ?? '200 (compute default)'} client connections`,
        };
      } catch (err) {
        return { poolSize: null, maxClientConn: null, note: `connection pooler settings not readable: ${failed(err)}` };
      }
    },
    close: async () => undefined,
  };
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

export interface MigrationsResult {
  applied: string[];
  alreadyApplied: string[];
  /** Recorded migrations whose stored hash differs from the file (drizzle ignores this; we report it). */
  hashMismatch: string[];
}

export async function applyMigrations(t: SqlTransport, folder: string, log: Log): Promise<MigrationsResult> {
  const migrations = readMigrationFiles({ migrationsFolder: folder });
  const journal = JSON.parse(await readFile(path.join(folder, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string; when: number }[] };
  await t.batch(
    `CREATE SCHEMA IF NOT EXISTS "drizzle";\n` +
      `CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint);`,
  );
  const recorded = await t.query('SELECT hash, created_at FROM "drizzle"."__drizzle_migrations" ORDER BY created_at');
  // drizzle's rule: a migration is pending when its journal time is newer than the newest recorded one.
  const newest = recorded.length ? Math.max(...recorded.map((r) => Number(r.created_at))) : -1;
  const result: MigrationsResult = { applied: [], alreadyApplied: [], hashMismatch: [] };
  for (const [index, migration] of migrations.entries()) {
    const tag = journal.entries[index]?.tag ?? `#${index}`;
    if (migration.folderMillis <= newest) {
      const record = recorded.find((r) => Number(r.created_at) === migration.folderMillis);
      if (record && record.hash !== migration.hash) result.hashMismatch.push(tag);
      result.alreadyApplied.push(tag);
      continue;
    }
    const statements = migration.sql.map((s) => s.trim()).filter(Boolean).map((s) => (s.endsWith(';') ? s : `${s};`));
    statements.push(`INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at") VALUES ('${migration.hash}', ${migration.folderMillis});`);
    log(`  applying ${tag} (${migration.sql.length} statements)`);
    await t.batch(statements.join('\n'));
    result.applied.push(tag);
  }
  return result;
}

export interface GuardsResult {
  triggers: string[];
  constraints: string[];
}

/** Trigger and constraint names a guards file creates (for the verification step). */
export function guardNames(guardsSql: string): GuardsResult {
  return {
    triggers: [...guardsSql.matchAll(/CREATE TRIGGER\s+(\w+)/g)].map((m) => m[1]!),
    constraints: [...guardsSql.matchAll(/ADD CONSTRAINT\s+(\w+)/g)].map((m) => m[1]!),
  };
}

export async function applyGuards(t: SqlTransport, file: string): Promise<GuardsResult> {
  const guardsSql = await readFile(file, 'utf8');
  await t.batch(`SET LOCAL client_min_messages = warning;\n${guardsSql}`);
  return guardNames(guardsSql);
}

export const DATA_API_ROLES = ['anon', 'authenticated', 'service_role'] as const;
export const FILES_BUCKET_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export const FILES_BUCKET_SIZE_LIMIT = 15 * 1024 * 1024;
const BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,62}$/;
/** Schemas that are not in the repository and get dropped: the wave 3 QA probe (tables t, u, function f; December 2026). */
export const LEFTOVER_SCHEMAS = ['ias_probe'] as const;
/** The event trigger that turns row level security on for tables created outside provisioning (Supabase lets `postgres` own one). */
export const RLS_EVENT_TRIGGER = 'ias_ensure_rls';

export interface HardeningOptions {
  filesBucket: string;
  backupsBucket: string;
  /** Data API (PostgREST): 'off' turns it off through the Management API (default); 'keep' only reports it. */
  dataApi?: 'off' | 'keep';
  /** SSL enforcement on database connections: 'on' enables it through the Management API (default); 'keep' only reports it. */
  sslEnforcement?: 'on' | 'keep';
}

export interface HardeningResult {
  rlsTables: number;
  /** Roles stripped of every privilege (PUBLIC always; the Data API roles when the server has them). */
  revokedFrom: string[];
  buckets: string[];
  /** Whether the RLS event trigger exists after this run (plain Postgres without superuser: unavailable). */
  rlsEventTrigger: 'present' | 'unavailable';
  droppedSchemas: string[];
}

/**
 * Statements that leave the application schemas closed to everyone but their owner: PUBLIC (whose
 * USAGE on `public` Supabase grants by default, and whose EXECUTE every new function gets) and the
 * Data API roles lose schema usage, table, sequence and routine privileges, now and by default for
 * what the owner creates later. All idempotent.
 */
export function revokeStatements(grantees: readonly string[]): string[] {
  const list = grantees.join(', ');
  return [
    `CREATE SCHEMA IF NOT EXISTS "drizzle";`,
    `REVOKE ALL ON SCHEMA public FROM ${list};`,
    `REVOKE ALL ON SCHEMA "drizzle" FROM ${list};`,
    `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${list};`,
    `REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM ${list};`,
    `REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM ${list};`,
    `REVOKE ALL ON ALL TABLES IN SCHEMA "drizzle" FROM ${list};`,
    `REVOKE ALL ON ALL SEQUENCES IN SCHEMA "drizzle" FROM ${list};`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM ${list};`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM ${list};`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ROUTINES FROM ${list};`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA "drizzle" REVOKE ALL ON TABLES FROM ${list};`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA "drizzle" REVOKE ALL ON SEQUENCES FROM ${list};`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA "drizzle" REVOKE ALL ON ROUTINES FROM ${list};`,
  ];
}

/**
 * Creates (or refreshes) the event trigger that enables row level security on every table created
 * in `public` from now on, so a table added by hand (dashboard, a future migration path) is never
 * readable through the Data API roles. Replaces the hand-made `ensure_rls`/`rls_auto_enable` pair
 * of the first deployment. Needs Supabase (where `postgres` may own event triggers) or a superuser:
 * elsewhere the block gives up cleanly and leaves nothing behind.
 */
export const RLS_EVENT_TRIGGER_SQL = `DO $ias$
BEGIN
  BEGIN
    EXECUTE 'DROP EVENT TRIGGER IF EXISTS ensure_rls';
    EXECUTE 'DROP FUNCTION IF EXISTS public.rls_auto_enable()';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'legacy ensure_rls kept: %', SQLERRM;
  END;
  BEGIN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.ias_rls_auto_enable() RETURNS event_trigger
      LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $body$
      DECLARE cmd record;
      BEGIN
        FOR cmd IN
          SELECT * FROM pg_event_trigger_ddl_commands()
          WHERE object_type IN ('table', 'partitioned table') AND schema_name = 'public'
        LOOP
          BEGIN
            EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', cmd.objid::regclass);
          EXCEPTION WHEN OTHERS THEN
            RAISE WARNING 'ias_rls_auto_enable: could not enable row level security on %: %', cmd.object_identity, SQLERRM;
          END;
        END LOOP;
      END
      $body$
    $fn$;
    EXECUTE 'REVOKE ALL ON FUNCTION public.ias_rls_auto_enable() FROM PUBLIC';
    IF NOT EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtname = '${RLS_EVENT_TRIGGER}') THEN
      EXECUTE $et$CREATE EVENT TRIGGER ${RLS_EVENT_TRIGGER} ON ddl_command_end
        WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
        EXECUTE FUNCTION public.ias_rls_auto_enable()$et$;
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    EXECUTE 'DROP FUNCTION IF EXISTS public.ias_rls_auto_enable()';
    RAISE NOTICE '${RLS_EVENT_TRIGGER} not created: %', SQLERRM;
  END;
END $ias$;`;

/** Supabase-specific: RLS everywhere, nothing for PUBLIC or the Data API roles, private buckets. Harmless on plain Postgres. */
export async function hardenSupabase(t: SqlTransport, options: HardeningOptions, log: Log): Promise<HardeningResult> {
  for (const name of [options.filesBucket, options.backupsBucket]) {
    if (!BUCKET_NAME.test(name)) throw new Error(`"${name}" is not a valid bucket name (lower-case letters, digits and dashes)`);
  }
  // Our API connects as the table owner (bypasses RLS); the Data API roles have no policies, so RLS denies them every row.
  await t.batch(`DO $ias$ DECLARE r record; BEGIN
  FOR r IN SELECT c.oid::regclass AS rel FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
  LOOP EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', r.rel); END LOOP;
END $ias$;`);
  const [rls] = await t.query(
    `SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relrowsecurity`,
  );
  log(`  row level security on ${Number(rls?.n ?? 0)} table(s)`);

  // The event trigger keeps it that way for tables created outside provisioning.
  await t.batch(`SET LOCAL client_min_messages = warning;\n${RLS_EVENT_TRIGGER_SQL}`);
  const [trigger] = await t.query(`SELECT EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtname = ${literal(RLS_EVENT_TRIGGER)}) AS present`);
  const rlsEventTrigger: HardeningResult['rlsEventTrigger'] = trigger?.present === true ? 'present' : 'unavailable';
  log(
    rlsEventTrigger === 'present'
      ? `  event trigger ${RLS_EVENT_TRIGGER}: new tables in public get row level security automatically`
      : `  event trigger ${RLS_EVENT_TRIGGER}: not available on this server (needs Supabase or a superuser); not Supabase, so nothing is exposed`,
  );

  const roles = (await t.query(`SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') ORDER BY 1`)).map((r) =>
    String(r.rolname),
  );
  // PUBLIC first: Supabase grants USAGE on public to everyone, and Postgres gives every new function EXECUTE for PUBLIC.
  const grantees = ['PUBLIC', ...roles];
  await t.batch(`SET LOCAL client_min_messages = warning;\n${revokeStatements(grantees).join('\n')}`);
  log(
    roles.length
      ? `  revoked every privilege on the public and drizzle schemas, tables, sequences and functions from ${grantees.join(', ')} (and by default for new objects)`
      : '  revoked every privilege on the public and drizzle schemas from PUBLIC (no Data API roles on this server: not Supabase)',
  );

  const droppedSchemas: string[] = [];
  for (const name of LEFTOVER_SCHEMAS) {
    const [row] = await t.query(`SELECT to_regnamespace(${literal(name)}) IS NOT NULL AS present`);
    if (row?.present === true) {
      await t.batch(`DROP SCHEMA "${name}" CASCADE;`);
      droppedSchemas.push(name);
    }
  }
  if (droppedSchemas.length) log(`  dropped leftover schema(s) not in the repository: ${droppedSchemas.join(', ')}`);

  const [storage] = await t.query(`SELECT to_regclass('storage.buckets') IS NOT NULL AS present`);
  const buckets: string[] = [];
  if (storage?.present === true) {
    const mimes = `ARRAY[${FILES_BUCKET_MIME_TYPES.map(literal).join(', ')}]`;
    await t.batch(
      `INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES\n` +
        `  (${literal(options.filesBucket)}, ${literal(options.filesBucket)}, false, ${FILES_BUCKET_SIZE_LIMIT}, ${mimes}),\n` +
        `  (${literal(options.backupsBucket)}, ${literal(options.backupsBucket)}, false, NULL, NULL)\n` +
        `ON CONFLICT (id) DO NOTHING;`,
    );
    const rows = await t.query(
      `SELECT id FROM storage.buckets WHERE id IN (${literal(options.filesBucket)}, ${literal(options.backupsBucket)}) AND public = false ORDER BY 1`,
    );
    buckets.push(...rows.map((r) => String(r.id)));
    log(`  private buckets: ${buckets.join(', ')}`);
  } else {
    log('  no storage schema on this server (not Supabase): no buckets created');
  }
  return { rlsTables: Number(rls?.n ?? 0), revokedFrom: grantees, buckets, rlsEventTrigger, droppedSchemas };
}

export interface ProjectSettingsReport {
  dataApi: DataApiState;
  sslEnforcement: SslEnforcementState;
  networkRestrictions: NetworkRestrictionsState;
  pooler: PoolerState;
}

/**
 * The part of the hardening that lives outside SQL: turns the Data API off and SSL enforcement on
 * (unless told to keep them), and reads the network restrictions and pooler settings for the report.
 * A Management API refusal is reported (and fails the verification), never thrown.
 */
export async function applyProjectSettings(api: ProjectSettingsApi, options: HardeningOptions, log: Log): Promise<ProjectSettingsReport> {
  const message = (err: unknown) => (err as Error).message;
  let dataApi: DataApiState;
  if ((options.dataApi ?? 'off') === 'off') {
    try {
      dataApi = await api.setDataApiSchemas([]);
      log(`  Data API turned off: ${dataApi.note}`);
    } catch (err) {
      dataApi = { exposedSchemas: null, note: `Data API could not be turned off: ${message(err)}` };
      log(`  ${dataApi.note}`);
    }
  } else {
    dataApi = await api.dataApi();
    log(`  ${dataApi.note} (kept as is: --data-api keep)`);
  }

  let ssl = await api.sslEnforcement();
  if ((options.sslEnforcement ?? 'on') === 'on' && ssl.enforced !== true) {
    try {
      ssl = await api.setSslEnforcement(true);
      log(`  SSL enforcement turned on: ${ssl.note}`);
    } catch (err) {
      ssl = { enforced: ssl.enforced, note: `SSL enforcement could not be turned on: ${message(err)}` };
      log(`  ${ssl.note}`);
    }
  } else {
    log(`  ${ssl.note}`);
  }

  const networkRestrictions = await api.networkRestrictions();
  log(`  ${networkRestrictions.note}`);
  const pooler = await api.pooler();
  log(`  ${pooler.note}`);
  return { dataApi, sslEnforcement: ssl, networkRestrictions, pooler };
}

export interface OwnerSpec {
  name: string;
  email: string;
}

/** `"Anthony Acosta <anthony@example.com>"` → { name, email } (email lower-cased and validated). */
export function parseOwnerSpec(input: string): OwnerSpec {
  const match = /^\s*(.+?)\s*<\s*([^<>\s]+)\s*>\s*$/.exec(input);
  if (!match) throw new Error(`--owner expects "Name <email>", got "${input}"`);
  const name = match[1]!.replace(/^["']|["']$/g, '').trim();
  if (name.length < 2 || name.length > 120) throw new Error(`--owner: the name "${name}" must have 2 to 120 characters`);
  const email = emailSchema.safeParse(match[2]);
  if (!email.success) throw new Error(`--owner: "${match[2]}" is not a valid email`);
  return { name, email: email.data };
}

export interface OwnerResult extends OwnerSpec {
  staffId: string;
  status: 'created' | 'invite_reissued' | 'invite_pending' | 'already_set_up' | 'promoted';
  /** Only when a new invite token was issued. */
  link?: string;
  expiresAt?: Date;
}

export interface OwnersOptions {
  owners: OwnerSpec[];
  language: Language;
  teamAppUrl: string;
  /** Void pending invite links and issue new ones (default: keep a valid pending invite as is). */
  reissueInvites?: boolean;
  now?: Date;
}

export async function ensureOwners(db: Database, options: OwnersOptions, log: Log): Promise<OwnerResult[]> {
  const now = options.now ?? new Date();
  const base = options.teamAppUrl.replace(/\/+$/, '');
  const results: OwnerResult[] = [];
  for (const owner of options.owners) {
    const [existing] = await db
      .select({ id: staffUsers.id, role: staffUsers.role, active: staffUsers.active, passwordHash: staffUsers.passwordHash })
      .from(staffUsers)
      .where(eq(staffUsers.email, owner.email))
      .limit(1);
    let staffId: string;
    let status: OwnerResult['status'];
    if (!existing) {
      const [row] = await db
        .insert(staffUsers)
        .values({ email: owner.email, name: owner.name, language: options.language, role: 'owner', invitedAt: now })
        .returning({ id: staffUsers.id });
      staffId = row!.id;
      status = 'created';
      await auditAuth(db, null, { action: 'staff.created', entityType: 'staff_user', entityId: staffId, metadata: { role: 'owner', via: 'provision' } });
    } else {
      staffId = existing.id;
      status = existing.passwordHash ? 'already_set_up' : 'invite_pending';
      if (existing.role !== 'owner' || !existing.active) {
        await db.update(staffUsers).set({ role: 'owner', active: true, updatedAt: now }).where(eq(staffUsers.id, staffId));
        await auditAuth(db, null, {
          action: existing.role !== 'owner' ? 'staff.role_changed' : 'staff.reactivated',
          entityType: 'staff_user',
          entityId: staffId,
          metadata: { from: existing.role, to: 'owner', via: 'provision' },
        });
        status = 'promoted';
      }
    }

    const result: OwnerResult = { ...owner, staffId, status };
    if (!existing?.passwordHash) {
      const [pending] = await db
        .select({ expiresAt: actionTokens.expiresAt })
        .from(actionTokens)
        .where(
          and(eq(actionTokens.staffUserId, staffId), eq(actionTokens.purpose, 'staff_invite'), isNull(actionTokens.consumedAt), gt(actionTokens.expiresAt, now)),
        )
        .orderBy(desc(actionTokens.expiresAt))
        .limit(1);
      if (pending && !options.reissueInvites) {
        result.expiresAt = pending.expiresAt;
        if (status === 'created') status = 'invite_pending';
      } else {
        const { token, expiresAt } = await createActionToken(db, staffId, 'staff_invite');
        await db.update(staffUsers).set({ invitedAt: now }).where(eq(staffUsers.id, staffId));
        if (existing) {
          await auditAuth(db, null, { action: 'staff.invited', entityType: 'staff_user', entityId: staffId, metadata: { via: 'provision' } });
          result.status = 'invite_reissued';
        }
        result.link = `${base}${STAFF_ACCEPT_INVITE_PATH}#token=${token}`;
        result.expiresAt = expiresAt;
      }
    }
    const note =
      result.status === 'created'
        ? 'created'
        : result.status === 'promoted'
          ? 'existing account made an active owner'
          : result.status === 'invite_reissued'
            ? 'new invite link issued'
            : result.status === 'invite_pending'
              ? `invite pending (valid until ${result.expiresAt?.toISOString() ?? '?'}; --reissue-invites makes a new link)`
              : 'already set up (has a password)';
    log(`  ${owner.name} <${owner.email}>: ${note}`);
    results.push(result);
  }
  return results;
}

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
  /** A warning does not fail the run. */
  warning?: boolean;
}

export interface VerifyOptions {
  guards: GuardsResult;
  migrationsFolder: string;
  owners: OwnerSpec[];
  supabase: HardeningOptions | null;
  /** Project settings read through the Management API (null with --via pg). */
  project?: ProjectSettingsReport | null;
}

/** Schemas a Supabase project (or plain Postgres) has besides ours; anything else is reported as not in the repository. */
export const PLATFORM_SCHEMAS = [
  'public', 'drizzle', 'auth', 'storage', 'realtime', 'extensions', 'graphql', 'graphql_public', 'vault', 'pgbouncer', 'pgsodium',
  'pgsodium_masks', 'net', 'supabase_functions', 'supabase_migrations', 'cron', 'pgtle', '_realtime', '_analytics', 'dbdev', 'pgmq',
  'topology', 'tiger', 'tiger_data',
];

/** Server connections the application needs at once (see docs/OPERATIONS.md, "Connection budget"). */
export const CONNECTION_BUDGET = { api: DEFAULT_API_POOL_MAX, worker: DEFAULT_WORKER_POOL_MAX, migration: 1 } as const;

/** Table names of the Drizzle schema (what a complete database must have). */
export function schemaTableNames(): string[] {
  return Object.values(schema as Record<string, unknown>)
    .filter((value): value is PgTable => is(value, PgTable))
    .map((table) => getTableName(table))
    .sort();
}

export async function verify(t: SqlTransport, options: VerifyOptions): Promise<Check[]> {
  const checks: Check[] = [];
  const check = (name: string, ok: boolean, detail: string, warning = false) => checks.push({ name, ok, detail, warning });
  const names = (rows: Row[], column: string) => new Set(rows.map((r) => String(r[column])));

  const expectedTables = schemaTableNames();
  const tables = names(await t.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`), 'tablename');
  const missingTables = expectedTables.filter((name) => !tables.has(name));
  check('tables', missingTables.length === 0, `${tables.size} in public, ${expectedTables.length} in the schema${missingTables.length ? `; missing: ${missingTables.join(', ')}` : ''}`);

  const migrations = readMigrationFiles({ migrationsFolder: options.migrationsFolder });
  const recorded = await t.query('SELECT hash, created_at FROM "drizzle"."__drizzle_migrations" ORDER BY created_at');
  const recordedHashes = new Set(recorded.map((r) => String(r.hash)));
  const unrecorded = migrations.filter((m) => !recordedHashes.has(m.hash)).length;
  check('migrations', unrecorded === 0, `${recorded.length} recorded, ${migrations.length} in the folder${unrecorded ? `; ${unrecorded} not recorded with a matching hash` : ''}`);

  const triggers = names(await t.query(`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal`), 'tgname');
  const missingTriggers = options.guards.triggers.filter((name) => !triggers.has(name));
  check('guard triggers', missingTriggers.length === 0, `${options.guards.triggers.length - missingTriggers.length}/${options.guards.triggers.length}${missingTriggers.length ? `; missing: ${missingTriggers.join(', ')}` : ''}`);
  const constraints = names(await t.query(`SELECT conname FROM pg_constraint WHERE connamespace = 'public'::regnamespace`), 'conname');
  const missingConstraints = options.guards.constraints.filter((name) => !constraints.has(name));
  check('guard checks', missingConstraints.length === 0, `${options.guards.constraints.length - missingConstraints.length}/${options.guards.constraints.length}${missingConstraints.length ? `; missing: ${missingConstraints.join(', ')}` : ''}`);

  const extraSchemas = (
    await t.query(
      `SELECT nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema' AND nspname NOT IN (${PLATFORM_SCHEMAS.map(literal).join(', ')}) ORDER BY 1`,
    )
  ).map((r) => String(r.nspname));
  check('schemas', extraSchemas.length === 0, extraSchemas.length ? `not in the repository: ${extraSchemas.join(', ')}` : 'public and drizzle (plus the platform schemas)', true);

  if (options.supabase) {
    const [rls] = await t.query(
      `SELECT count(*)::int AS total, (count(*) FILTER (WHERE c.relrowsecurity))::int AS enabled FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`,
    );
    check('row level security', Number(rls?.enabled) === Number(rls?.total) && Number(rls?.total) > 0, `${Number(rls?.enabled)}/${Number(rls?.total)} tables`);
    const [trigger] = await t.query(`SELECT EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtname = ${literal(RLS_EVENT_TRIGGER)}) AS present`);
    check(
      'RLS event trigger',
      trigger?.present === true,
      trigger?.present === true ? `${RLS_EVENT_TRIGGER} enables row level security on new tables` : `${RLS_EVENT_TRIGGER} missing (plain Postgres without superuser: expected)`,
      true,
    );
    const roles = (await t.query(`SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') ORDER BY 1`)).map((r) => String(r.rolname));
    if (roles.length) {
      // has_*_privilege sees grants from any grantor, PUBLIC's included (information_schema only shows the caller's).
      const list = roles.map(literal).join(', ');
      const [p] = await t.query(
        `SELECT
           (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN pg_roles r
             WHERE n.nspname IN ('public', 'drizzle') AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND r.rolname IN (${list})
               AND has_table_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'))::int AS tables,
           (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN pg_roles r
             WHERE n.nspname IN ('public', 'drizzle') AND c.relkind = 'S' AND r.rolname IN (${list})
               AND has_sequence_privilege(r.rolname, c.oid, 'USAGE, SELECT, UPDATE'))::int AS sequences,
           (SELECT count(*) FROM pg_roles r WHERE r.rolname IN (${list})
               AND (has_schema_privilege(r.rolname, 'public', 'USAGE, CREATE') OR has_schema_privilege(r.rolname, 'drizzle', 'USAGE, CREATE')))::int AS schemas,
           (SELECT count(*) FROM pg_proc f JOIN pg_namespace n ON n.oid = f.pronamespace CROSS JOIN pg_roles r
             WHERE n.nspname IN ('public', 'drizzle') AND r.rolname IN (${list}) AND has_function_privilege(r.rolname, f.oid, 'EXECUTE'))::int AS functions`,
      );
      const left = [
        [Number(p?.schemas), 'schema usage'],
        [Number(p?.tables), 'table'],
        [Number(p?.sequences), 'sequence'],
        [Number(p?.functions), 'function'],
      ] as const;
      const remaining = left.filter(([n]) => n > 0).map(([n, what]) => `${n} ${what} privilege(s)`);
      check(
        'Data API roles without privileges',
        remaining.length === 0,
        remaining.length ? `${roles.join('/')} still hold ${remaining.join(', ')}` : `${roles.join('/')} hold no schema, table, sequence or function privilege in public or drizzle`,
      );
    } else {
      check('Data API roles without privileges', true, 'no Data API roles on this server (not Supabase)');
    }
    const [storage] = await t.query(`SELECT to_regclass('storage.buckets') IS NOT NULL AS present`);
    if (storage?.present === true) {
      const wanted = [options.supabase.filesBucket, options.supabase.backupsBucket];
      const buckets = await t.query(`SELECT id, public FROM storage.buckets WHERE id IN (${wanted.map(literal).join(', ')})`);
      const privateIds = new Set(buckets.filter((b) => b.public === false).map((b) => String(b.id)));
      const missing = wanted.filter((id) => !privateIds.has(id));
      check('buckets', missing.length === 0, missing.length ? `missing or public: ${missing.join(', ')}` : `${wanted.join(', ')} (private)`);
    } else {
      check('buckets', false, 'storage schema not found');
    }
    if (options.project) {
      const { dataApi, sslEnforcement, networkRestrictions, pooler } = options.project;
      const wantOff = (options.supabase.dataApi ?? 'off') === 'off';
      const off = dataApi.exposedSchemas !== null && dataApi.exposedSchemas.length === 0;
      const exposesPublic = dataApi.exposedSchemas?.includes('public') ?? true;
      check(
        'Data API',
        wantOff ? off : !exposesPublic,
        off || !exposesPublic
          ? dataApi.note
          : `${dataApi.note}. RLS is on and the roles have no privileges, so it returns nothing; turn it off with db:provision (default) or in Project Settings → Data API`,
        !wantOff,
      );
      const wantSsl = (options.supabase.sslEnforcement ?? 'on') === 'on';
      check('SSL enforcement', sslEnforcement.enforced === true, sslEnforcement.note, !wantSsl);
      check(
        'network restrictions',
        networkRestrictions.openToAll === false,
        networkRestrictions.openToAll === false ? networkRestrictions.note : `${networkRestrictions.note}; restrict to Render's outbound IPs at go-live (docs/OPERATIONS.md section 3)`,
        true,
      );
      const poolSize = pooler.poolSize ?? DEFAULT_POOLER_POOL_SIZE;
      const needed = CONNECTION_BUDGET.api + CONNECTION_BUDGET.worker + CONNECTION_BUDGET.migration;
      check(
        'connection pooler',
        pooler.poolSize !== null || pooler.note.includes('compute default') ? poolSize >= needed : false,
        `${pooler.note}; the API (${CONNECTION_BUDGET.api}) + worker (${CONNECTION_BUDGET.worker}) + a pre-deploy migration (${CONNECTION_BUDGET.migration}) need ${needed}`,
        true,
      );
    }
  }

  const [settings] = await t.query(`SELECT count(*)::int AS n FROM business_settings WHERE id = 1`);
  check('business settings', Number(settings?.n) === 1, Number(settings?.n) === 1 ? 'row 1 present' : 'row 1 missing');
  const [priceBook] = await t.query(`SELECT count(*)::int AS n, (count(*) FILTER (WHERE active))::int AS active FROM price_book_items`);
  check('price book', Number(priceBook?.n) > 0, `${Number(priceBook?.n)} item(s), ${Number(priceBook?.active)} active`);

  const owners = await t.query(`SELECT email, password_hash IS NOT NULL AS has_password FROM staff_users WHERE role = 'owner' AND active = true ORDER BY email`);
  const ownerEmails = names(owners, 'email');
  const missingOwners = options.owners.filter((o) => !ownerEmails.has(o.email));
  check(
    'owners',
    missingOwners.length === 0 && ownerEmails.size > 0,
    `${ownerEmails.size} active owner(s)${missingOwners.length ? `; missing: ${missingOwners.map((o) => o.email).join(', ')}` : ''}`,
  );

  const [smoke] = await t.query(`SELECT (SELECT count(*) FROM customers)::int AS customers, (SELECT count(*) FROM jobs)::int AS jobs, now() AS now`);
  check('smoke query', smoke !== undefined, smoke ? `${Number(smoke.customers)} customer(s), ${Number(smoke.jobs)} job(s), server time ${String(smoke.now)}` : 'no row');
  return checks;
}

// ---------------------------------------------------------------------------
// The whole run
// ---------------------------------------------------------------------------

export interface ProvisionOptions {
  transport: SqlTransport;
  owners: OwnerSpec[];
  /** Language of new owner accounts (default en: English is the default everywhere). */
  language?: Language;
  /**
   * Refresh every price book item imported from Housecall Pro from the export
   * files (`seedPriceBookFromHousecall` with `force`): prices, costs, texts and
   * active flags edited in the app are overwritten. Default: only add missing items.
   * Fails when the exports are not on this machine (nothing would be refreshed).
   */
  refreshPriceBook?: boolean;
  /** Base of the invite links (PUBLIC_TEAM_APP_URL). */
  teamAppUrl: string;
  /** Supabase hardening + buckets; null skips the step (plain Postgres). */
  supabase: HardeningOptions | null;
  /** Data API / SSL enforcement / network / pooler settings (Management API transport only). */
  projectSettings?: ProjectSettingsApi;
  reissueInvites?: boolean;
  /** Extra data seeders run after the built-in ones (e.g. the full price book import). */
  extraSeeds?: { name: string; run: (db: Database) => Promise<string | void> }[];
  migrationsFolder?: string;
  guardsFile?: string;
  log?: Log;
  now?: Date;
}

export interface ProvisionReport {
  transport: string;
  migrations: MigrationsResult;
  guards: GuardsResult;
  hardening: HardeningResult | null;
  /** Project settings after the run (null without the Management API). */
  project: ProjectSettingsReport | null;
  settingsCreated: boolean;
  /** Result of the forced Housecall refresh (`refreshPriceBook`), null when not requested. */
  priceBookRefresh: HousecallSeedResult | null;
  owners: OwnerResult[];
  checks: Check[];
  ok: boolean;
}

export async function provision(options: ProvisionOptions): Promise<ProvisionReport> {
  const log = options.log ?? (() => undefined);
  const t = options.transport;
  const folder = options.migrationsFolder ?? defaultMigrationsFolder();
  const guardsFile = options.guardsFile ?? guardsPath();
  log(`Provisioning ${t.label}`);

  log('1. Migrations');
  const migrations = await applyMigrations(t, folder, log);
  log(`  ${migrations.applied.length} applied, ${migrations.alreadyApplied.length} already recorded${migrations.hashMismatch.length ? `; HASH MISMATCH: ${migrations.hashMismatch.join(', ')}` : ''}`);

  log('2. Integrity guards');
  const guards = await applyGuards(t, guardsFile);
  log(`  ${guards.triggers.length} triggers, ${guards.constraints.length} checks (re)applied`);

  let hardening: HardeningResult | null = null;
  let project: ProjectSettingsReport | null = null;
  if (options.supabase) {
    log('3. Supabase hardening');
    hardening = await hardenSupabase(t, options.supabase, log);
    if (options.projectSettings) {
      project = await applyProjectSettings(options.projectSettings, options.supabase, log);
    } else {
      log('  project settings (Data API, SSL enforcement, network restrictions, pooler): only through --via supabase; see docs/OPERATIONS.md section 3');
    }
  } else {
    log('3. Supabase hardening: skipped (not a Supabase database)');
  }

  log('4. Business settings and price book');
  const seeded = await seed(t.db, { demo: false, nodeEnv: 'production', log: (line) => log(`  ${line}`) });
  let priceBookRefresh: HousecallSeedResult | null = null;
  if (options.refreshPriceBook) {
    log('  refreshing the price book from the Housecall Pro exports (force)');
    priceBookRefresh = await seedPriceBookFromHousecall(t.db, { force: true, log: (line) => log(`  ${line}`) });
    if (priceBookRefresh.missingFiles) {
      throw new Error(
        '--refresh-pricebook needs the Housecall Pro exports (services.csv, materials.csv) in src/db/seed-data/housecall or PRICEBOOK_DIR: nothing was refreshed',
      );
    }
  }
  for (const extra of options.extraSeeds ?? []) {
    const note = await extra.run(t.db);
    log(`  ${extra.name}: ${note ?? 'done'}`);
  }

  log('5. Owners');
  const owners = options.owners.length
    ? await ensureOwners(
        t.db,
        {
          owners: options.owners,
          language: options.language ?? 'en',
          teamAppUrl: options.teamAppUrl,
          reissueInvites: options.reissueInvites ?? false,
          ...(options.now ? { now: options.now } : {}),
        },
        log,
      )
    : [];
  if (!options.owners.length) log('  none requested (--owner "Name <email>")');

  log('6. Verification');
  const checks = await verify(t, { guards, migrationsFolder: folder, owners: options.owners, supabase: options.supabase, project });
  for (const c of checks) log(`  [${c.ok ? 'ok' : c.warning ? 'warn' : 'MISSING'}] ${c.name}: ${c.detail}`);
  const ok = checks.every((c) => c.ok || c.warning);
  log(ok ? 'Database ready.' : 'Database NOT ready: see the items marked MISSING.');
  return { transport: t.label, migrations, guards, hardening, project, settingsCreated: seeded.settingsCreated, priceBookRefresh, owners, checks, ok };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const USAGE = `Usage:
  db:provision --via pg [--database-url <url>] [--owner "Name <email>"]... [options]
  db:provision --via supabase --project <ref> [--owner "Name <email>"]... [options]

Options:
  --via <pg|supabase>       transport (default: supabase when --project is given, else pg)
  --project <ref>           Supabase project ref (or SUPABASE_PROJECT_REF); token from SUPABASE_ACCESS_TOKEN when set
  --database-url <url>      Postgres URL for --via pg (default: DATABASE_URL)
  --owner "Name <email>"    owner account to create or keep (repeatable)
  --language <en|es>        language of new owner accounts (default en)
  --team-app-url <url>      base of the invite links (default: PUBLIC_TEAM_APP_URL, else https://team.iasflorida.com)
  --invites-file <path>     write the invite links to this file (mode 600) instead of printing them
  --reissue-invites         void pending invite links and issue new ones
  --refresh-pricebook       refresh every price book item imported from Housecall Pro from the export files
                            (services.csv, materials.csv in src/db/seed-data/housecall or PRICEBOOK_DIR); overwrites
                            prices, costs, texts and active flags edited in the app. Default: only add missing items.
  --hardening <auto|on|off> Supabase hardening (default auto: on for --via supabase or a *.supabase.co/.com host)
  --data-api <off|keep>     --via supabase only: turn the Data API off (default) or leave it and only report it
  --ssl-enforcement <on|keep>
                            --via supabase only: enforce SSL on database connections (default) or only report it
  --files-bucket <name>     storage bucket for files (default: SUPABASE_FILES_BUCKET or ias-files)
  --backups-bucket <name>   storage bucket for backups (default: SUPABASE_BACKUPS_BUCKET or ias-backups)
  -h, --help`;

export interface CliIo {
  out: Log;
  err: Log;
  env: NodeJS.ProcessEnv;
}

export async function main(argv: string[], io: CliIo = { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`), env: process.env }): Promise<number> {
  let values: {
    via?: string;
    project?: string;
    'database-url'?: string;
    owner?: string[];
    language?: string;
    'team-app-url'?: string;
    'invites-file'?: string;
    'reissue-invites'?: boolean;
    'refresh-pricebook'?: boolean;
    hardening?: string;
    'data-api'?: string;
    'ssl-enforcement'?: string;
    'files-bucket'?: string;
    'backups-bucket'?: string;
    help?: boolean;
  };
  try {
    values = parseArgs({
      args: argv,
      options: {
        via: { type: 'string' },
        project: { type: 'string' },
        'database-url': { type: 'string' },
        owner: { type: 'string', multiple: true },
        language: { type: 'string' },
        'team-app-url': { type: 'string' },
        'invites-file': { type: 'string' },
        'reissue-invites': { type: 'boolean' },
        'refresh-pricebook': { type: 'boolean' },
        hardening: { type: 'string' },
        'data-api': { type: 'string' },
        'ssl-enforcement': { type: 'string' },
        'files-bucket': { type: 'string' },
        'backups-bucket': { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
      strict: true,
    }).values;
  } catch (error) {
    io.err(`Error: ${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    io.out(USAGE);
    return 0;
  }

  let transport: SqlTransport | undefined;
  try {
    const owners = (values.owner ?? []).map(parseOwnerSpec);
    const language = values.language ?? 'en';
    if (language !== 'es' && language !== 'en') throw new Error('--language must be en or es');
    const projectRef = values.project ?? io.env.SUPABASE_PROJECT_REF;
    const via = values.via ?? (projectRef ? 'supabase' : 'pg');
    const hardeningMode = values.hardening ?? 'auto';
    if (!['auto', 'on', 'off'].includes(hardeningMode)) throw new Error('--hardening must be auto, on or off');
    const dataApiMode = values['data-api'] ?? 'off';
    if (dataApiMode !== 'off' && dataApiMode !== 'keep') throw new Error('--data-api must be off or keep');
    const sslMode = values['ssl-enforcement'] ?? 'on';
    if (sslMode !== 'on' && sslMode !== 'keep') throw new Error('--ssl-enforcement must be on or keep');
    const buckets: HardeningOptions = {
      filesBucket: values['files-bucket'] ?? io.env.SUPABASE_FILES_BUCKET ?? 'ias-files',
      backupsBucket: values['backups-bucket'] ?? io.env.SUPABASE_BACKUPS_BUCKET ?? 'ias-backups',
      dataApi: dataApiMode,
      sslEnforcement: sslMode,
    };

    let supabase: HardeningOptions | null;
    let projectSettings: ProjectSettingsApi | undefined;
    if (via === 'supabase') {
      if (!projectRef) throw new Error('--via supabase needs --project <ref> (or SUPABASE_PROJECT_REF)');
      const sb = createSupabaseTransport({ projectRef, accessToken: io.env.SUPABASE_ACCESS_TOKEN });
      transport = sb;
      projectSettings = sb;
      supabase = hardeningMode === 'off' ? null : buckets;
    } else if (via === 'pg') {
      const url = values['database-url'] ?? io.env.DATABASE_URL;
      if (!url) throw new Error('--via pg needs --database-url <url> (or DATABASE_URL)');
      transport = createPgTransport(url);
      const isSupabaseHost = /\.supabase\.(co|com)$/.test(connectionSettings(url).host);
      supabase = hardeningMode === 'on' || (hardeningMode === 'auto' && isSupabaseHost) ? buckets : null;
    } else {
      throw new Error('--via must be pg or supabase');
    }

    const report = await provision({
      transport,
      owners,
      language,
      teamAppUrl: values['team-app-url'] ?? io.env.PUBLIC_TEAM_APP_URL ?? 'https://team.iasflorida.com',
      supabase,
      ...(projectSettings ? { projectSettings } : {}),
      reissueInvites: values['reissue-invites'] ?? false,
      refreshPriceBook: values['refresh-pricebook'] ?? false,
      log: io.out,
    });

    const invites = report.owners.filter((o) => o.link);
    if (invites.length) {
      const lines = invites.map((o) => `${o.name} <${o.email}>: ${o.link}  (single use, valid until ${o.expiresAt?.toISOString()})`);
      if (values['invites-file']) {
        const file = path.resolve(values['invites-file']);
        await writeFile(file, `${lines.join('\n')}\n`, { mode: 0o600 });
        io.out(`\n${invites.length} invite link(s) written to ${file} (not shown here). Send each one privately to its owner.`);
      } else {
        io.out('\nSend each invite link privately to its owner (single use, 72 h). They choose a password, then set up two-step verification:\n');
        for (const line of lines) io.out(`  ${line}`);
      }
    }
    return report.ok ? 0 : 1;
  } catch (error) {
    const err = error as Error;
    io.err(`Error: ${err.message}`);
    return 1;
  } finally {
    await transport?.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = await main(process.argv.slice(2));
}
