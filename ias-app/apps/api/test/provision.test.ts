/**
 * Database provisioning (src/db/provision.ts): the pure helpers, the Supabase
 * Management API transport against a fake fetch, and the whole run against a
 * scratch database on the local Postgres (created and dropped here).
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectionSettings, createDb } from '../src/db/client';
import { migrationsFolder } from '../src/db/migrations';
import {
  applyProjectSettings,
  createPgTransport,
  createProxyDb,
  createSupabaseTransport,
  ensureOwners,
  guardNames,
  hardenSupabase,
  inlineParams,
  literal,
  main,
  ManagementApiError,
  parseOwnerSpec,
  provision,
  revokeStatements,
  schemaTableNames,
  verify,
  wrapForArrays,
  type ProjectSettingsApi,
  type Row,
} from '../src/db/provision';
import { actionTokens, auditLog, priceBookItems, staffUsers } from '../src/db/schema';
import { sha256Hex } from '../src/lib/crypto';

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://ias:ias_dev_password@127.0.0.1:54329/ias';
const OWNERS = [
  { name: 'Anthony Acosta', email: 'owner.one@example.com' },
  { name: 'Oscar Carmona', email: 'owner.two@example.com' },
];
const TEAM_URL = 'https://team.example.com';
const tokenOf = (link: string) => /#token=([A-Za-z0-9_-]+)$/.exec(link)![1]!;

/** A two-item Housecall Pro export (the real files hold costs and are not in the repository). */
const HOUSECALL_SERVICES = [
  'industry,industry_uuid,category,uuid,name,description,price,cost,taxable,unit_of_measure,task_code,online_booking_enabled',
  'HVAC,ind_1,Blower Motors,olit_prov_1,Replace Blower Motor,"Restore airflow.",$909.50,$196.32,false,1,Replace Blower Motor_HVAC_SERVICE_0077,true',
].join('\n');
const HOUSECALL_MATERIALS = [
  'category,subcategory_1,uuid,name,description,part_number,price,cost,taxable,unit_of_measure,material_markup_enabled',
  'Electrical Parts,Dual run capacitor,pbmat_prov_1,Dual Run Capacitor 45/5 MFD 440V,"TITAN HD.",PRCFD455A,$67.43,$26.97,false,each,true',
].join('\n');

function housecallFixtureDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'ias-provision-housecall-'));
  writeFileSync(path.join(dir, 'services.csv'), HOUSECALL_SERVICES);
  writeFileSync(path.join(dir, 'materials.csv'), HOUSECALL_MATERIALS);
  writeFileSync(path.join(dir, 'translations.json'), JSON.stringify({ items: { olit_prov_1: { name: 'Cambio de motor del soplador' } } }));
  return dir;
}

/** Runs `fn` with PRICEBOOK_DIR pointing at `dir` (the seed reads the Housecall exports from there). */
async function withPricebookDir<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const previous = process.env.PRICEBOOK_DIR;
  process.env.PRICEBOOK_DIR = dir;
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env.PRICEBOOK_DIR;
    else process.env.PRICEBOOK_DIR = previous;
  }
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

describe('SQL literals and parameter inlining', () => {
  it('quotes every parameter type the way Postgres reads it', () => {
    expect(literal(null)).toBe('NULL');
    expect(literal(undefined)).toBe('NULL');
    expect(literal("it's")).toBe("'it''s'");
    expect(literal('back\\slash')).toBe("'back\\slash'");
    expect(literal(42)).toBe('42');
    expect(literal(1.5)).toBe('1.5');
    expect(literal(Number.NaN)).toBe("'NaN'");
    expect(literal(10n)).toBe('10');
    expect(literal(true)).toBe('true');
    expect(literal(new Date('2026-12-01T08:00:00.000Z'))).toBe("'2026-12-01T08:00:00.000Z'");
    expect(literal(Buffer.from('abc'))).toBe("'\\x616263'::bytea");
    expect(literal(['a', 1])).toBe("ARRAY['a', 1]");
    expect(literal([])).toBe("'{}'");
    expect(literal({ k: "v'" })).toBe(`'{"k":"v''"}'`);
    expect(() => literal(Symbol('x'))).toThrow(/Cannot inline/);
  });

  it('replaces $n placeholders and checks the count', () => {
    expect(inlineParams('select $1::text as a, $2 as b, $1 as c', ["x'y", 5])).toBe("select 'x''y'::text as a, 5 as b, 'x''y' as c");
    expect(() => inlineParams('select $1, $2', ['only one'])).toThrow(/\$2/);
    expect(() => inlineParams('select $1', ['a', 'b'])).toThrow(/uses 1 parameter/);
    expect(inlineParams('select $$x$$ as dollar_quoted', [])).toBe('select $$x$$ as dollar_quoted');
  });

  it('wraps statements so rows come back as JSON arrays', () => {
    expect(wrapForArrays('select 1 as a, 2 as a;')).toBe(
      'WITH "__ias_q" AS (select 1 as a, 2 as a) SELECT (SELECT json_agg(e.value ORDER BY e.ordinality) FROM json_each(row_to_json(q)) WITH ORDINALITY e) AS "row" FROM "__ias_q" q',
    );
  });

  it('parses owner specs and refuses bad ones', () => {
    expect(parseOwnerSpec('Anthony Acosta <Anthony.Acosta@Example.com>')).toEqual({ name: 'Anthony Acosta', email: 'anthony.acosta@example.com' });
    expect(parseOwnerSpec(' "Oscar Carmona" < oscar@iasflorida.com > ')).toEqual({ name: 'Oscar Carmona', email: 'oscar@iasflorida.com' });
    expect(() => parseOwnerSpec('oscar@iasflorida.com')).toThrow(/Name <email>/);
    expect(() => parseOwnerSpec('X <oscar@iasflorida.com>')).toThrow(/2 to 120/);
    expect(() => parseOwnerSpec('Oscar <not-an-email>')).toThrow(/not a valid email/);
  });

  it('reads the guard names from the SQL file and the table names from the schema', () => {
    const guards = guardNames(readFileSync(path.join(migrationsFolder(), '..', 'src', 'db', 'sql', 'guards.sql'), 'utf8'));
    expect(guards.triggers).toContain('audit_log_append_only');
    expect(guards.triggers.length).toBeGreaterThanOrEqual(6);
    expect(guards.constraints).toContain('invoices_amounts_check');
    const tables = schemaTableNames();
    expect(tables).toContain('staff_users');
    expect(tables).toContain('price_book_items');
    expect(tables.length).toBeGreaterThanOrEqual(34);
  });
});

describe('DATABASE_URL ssl settings', () => {
  it('maps sslmode to node-postgres options and strips it from the URL', () => {
    const plain = connectionSettings('postgres://u:p@localhost:5432/db');
    expect(plain).toMatchObject({ ssl: undefined, sslMode: null, unverified: false, connectionString: 'postgres://u:p@localhost:5432/db' });

    const require = connectionSettings('postgres://u:p@aws-2-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require&application_name=x');
    expect(require.ssl).toEqual({ rejectUnauthorized: false });
    expect(require.unverified).toBe(true);
    expect(require.connectionString).toBe('postgres://u:p@aws-2-us-east-1.pooler.supabase.com:5432/postgres?application_name=x');
    expect(require.host).toBe('aws-2-us-east-1.pooler.supabase.com');

    const full = connectionSettings('postgres://u:p@db.example.com/db?sslmode=verify-full', { sslCa: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----' });
    expect(full.ssl).toMatchObject({ rejectUnauthorized: true, servername: 'db.example.com', ca: expect.stringContaining('BEGIN CERTIFICATE') });
    expect(full.unverified).toBe(false);

    const base64Ca = Buffer.from('-----BEGIN CERTIFICATE-----\nxyz\n-----END CERTIFICATE-----').toString('base64');
    const verifyCa = connectionSettings('postgres://u:p@db.example.com/db?sslmode=verify-ca', { sslCa: base64Ca });
    expect(verifyCa.ssl).toMatchObject({ rejectUnauthorized: true, ca: expect.stringContaining('xyz') });
    expect(typeof (verifyCa.ssl as { checkServerIdentity?: unknown }).checkServerIdentity).toBe('function');

    expect(connectionSettings('postgres://u:p@localhost/db?sslmode=disable').ssl).toBe(false);
    expect(() => connectionSettings('postgres://u:p@localhost/db?sslmode=maybe')).toThrow(/unknown sslmode/);
  });
});

// ---------------------------------------------------------------------------
// Supabase Management API transport (fake fetch)
// ---------------------------------------------------------------------------

interface ApiCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function fakeApi(respond: (call: ApiCall) => Response) {
  const calls: ApiCall[] = [];
  const fetchImpl = async (input: string, init?: RequestInit) => {
    const call: ApiCall = {
      url: input,
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    };
    calls.push(call);
    return respond(call);
  };
  return { calls, fetch: fetchImpl };
}
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });
const REF = 'abcdefghijklmnopqrst';
const BUCKETS = { filesBucket: 'ias-files', backupsBucket: 'ias-backups' };

/** An in-memory stand-in for the Management API's project settings. */
function fakeProjectSettings() {
  const state = { schemas: 'public, graphql_public', ssl: false };
  const api: ProjectSettingsApi = {
    dataApi: async () => ({ exposedSchemas: state.schemas.split(/,\s*/).filter(Boolean), note: `exposes ${state.schemas || 'nothing'}` }),
    setDataApiSchemas: async (schemas) => {
      state.schemas = schemas.join(', ');
      return { exposedSchemas: schemas, note: schemas.length ? `exposes ${schemas.join(', ')}` : 'Data API off (no exposed schema)' };
    },
    sslEnforcement: async () => ({ enforced: state.ssl, note: state.ssl ? 'enforced' : 'not enforced' }),
    setSslEnforcement: async (enforced) => {
      state.ssl = enforced;
      return { enforced, note: enforced ? 'enforced' : 'not enforced' };
    },
    networkRestrictions: async () => ({ openToAll: true, cidrs: ['0.0.0.0/0'], note: 'open' }),
    pooler: async () => ({ poolSize: null, maxClientConn: null, note: 'connection pooler: 15 (compute default)' }),
  };
  return { api, state };
}

describe('Supabase Management API transport', () => {
  it('posts the SQL to the query endpoint and sends no Authorization header unless a real token is given', async () => {
    const { calls, fetch } = fakeApi(() => json([{ n: 1 }], 201));
    const t = createSupabaseTransport({ projectRef: REF, accessToken: 'proxy-injected', fetch });
    expect(await t.batch('select 1 as n')).toEqual([{ n: 1 }]);
    expect(calls[0]).toMatchObject({ url: `https://api.supabase.com/v1/projects/${REF}/database/query`, method: 'POST', body: { query: 'select 1 as n' } });
    expect(calls[0]!.headers.authorization).toBeUndefined();

    const withToken = fakeApi(() => json([], 201));
    await createSupabaseTransport({ projectRef: REF, accessToken: 'sbp_real_token', fetch: withToken.fetch }).batch('select 1');
    expect(withToken.calls[0]!.headers.authorization).toBe('Bearer sbp_real_token');
    expect(() => createSupabaseTransport({ projectRef: 'nope' })).toThrow(/project ref/);
  });

  it('inlines parameters, reports SQL errors without the token, and retries rate limits', async () => {
    let attempts = 0;
    const { calls, fetch } = fakeApi((call) => {
      const query = (call.body as { query: string }).query;
      if (query.includes('limited')) {
        attempts += 1;
        return attempts < 3 ? json({ message: 'Too many requests' }, 429, { 'retry-after': '1' }) : json([{ ok: true }], 201);
      }
      if (query.includes('1/0')) return json({ message: 'Failed to run sql query: ERROR:  22012: division by zero\n' }, 400);
      return json([], 201);
    });
    const waits: number[] = [];
    const t = createSupabaseTransport({ projectRef: REF, accessToken: 'sbp_secret_value', fetch, sleep: async (ms) => void waits.push(ms) });
    await t.query('insert into t (a, b) values ($1, $2)', ["o'brien", 7]);
    expect((calls.at(-1)!.body as { query: string }).query).toBe("insert into t (a, b) values ('o''brien', 7)");

    const err = await t.batch('select 1/0').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ManagementApiError);
    expect((err as ManagementApiError).status).toBe(400);
    expect((err as Error).message).toMatch(/HTTP 400.*division by zero/);
    expect((err as Error).message).not.toContain('sbp_secret_value');

    expect(await t.batch('select limited')).toEqual([{ ok: true }]);
    expect(waits).toEqual([1000, 1000]);
  });

  it('reads the Data API setting without exposing anything else from the response, and turns it off with a PATCH', async () => {
    let dbSchema = 'public, graphql_public';
    const { calls, fetch } = fakeApi((call) => {
      if (!call.url.endsWith('/postgrest')) return json([], 201);
      if (call.method === 'PATCH') dbSchema = String((call.body as { db_schema: string }).db_schema);
      return json({ db_schema: dbSchema, max_rows: 1000, ...(call.method === 'GET' ? { jwt_secret: 'never-shown' } : {}) });
    });
    const t = createSupabaseTransport({ projectRef: REF, fetch });
    const state = await t.dataApi();
    expect(state.exposedSchemas).toEqual(['public', 'graphql_public']);
    expect(JSON.stringify(state)).not.toContain('never-shown');

    const off = await t.setDataApiSchemas([]);
    expect(calls.at(-1)).toMatchObject({ method: 'PATCH', body: { db_schema: '' } });
    expect(off).toEqual({ exposedSchemas: [], note: 'Data API off (no exposed schema)' });
    expect((await t.dataApi()).exposedSchemas).toEqual([]);
    expect((await t.setDataApiSchemas(['public'])).exposedSchemas).toEqual(['public']);

    const broken = createSupabaseTransport({ projectRef: REF, fetch: fakeApi(() => json({ message: 'nope', jwt_secret: 'leak-in-error' }, 403)).fetch });
    const failed = await broken.dataApi();
    expect(failed.exposedSchemas).toBeNull();
    expect(failed.note).not.toContain('leak-in-error');
    expect(failed.note).not.toContain('nope');
    const patchErr = (await broken.setDataApiSchemas([]).catch((e: unknown) => e)) as Error;
    expect(patchErr).toBeInstanceOf(ManagementApiError);
    expect(patchErr.message).toMatch(/HTTP 403.*response not shown/);
    expect(patchErr.message).not.toContain('leak-in-error');
  });

  it('reads and sets SSL enforcement, reads network restrictions and the pooler without keeping connection details', async () => {
    let enforced = false;
    const { calls, fetch } = fakeApi((call) => {
      if (call.url.endsWith('/ssl-enforcement')) {
        if (call.method === 'PUT') enforced = Boolean((call.body as { requestedConfig: { database: boolean } }).requestedConfig.database);
        return json({ currentConfig: { database: enforced }, appliedSuccessfully: true });
      }
      if (call.url.endsWith('/network-restrictions')) return json({ entitlement: 'allowed', config: { dbAllowedCidrs: ['0.0.0.0/0'], dbAllowedCidrsV6: ['::/0'] }, status: 'applied' });
      if (call.url.endsWith('/config/database/pooler')) {
        return json([
          { identifier: REF, database_type: 'PRIMARY', db_user: 'postgres.secret', db_host: 'db.host', connection_string: 'postgresql://x:[YOUR-PASSWORD]@h/p', default_pool_size: null, max_client_conn: null, pool_mode: 'transaction' },
        ]);
      }
      return json([], 201);
    });
    const t = createSupabaseTransport({ projectRef: REF, fetch });
    expect(await t.sslEnforcement()).toMatchObject({ enforced: false });
    expect(await t.setSslEnforcement(true)).toMatchObject({ enforced: true });
    expect(calls.at(-1)).toMatchObject({ method: 'PUT', body: { requestedConfig: { database: true } } });
    expect(await t.sslEnforcement()).toMatchObject({ enforced: true });
    const network = await t.networkRestrictions();
    expect(network).toMatchObject({ openToAll: true, cidrs: ['0.0.0.0/0', '::/0'] });
    const pooler = await t.pooler();
    expect(pooler).toMatchObject({ poolSize: null, maxClientConn: null });
    expect(JSON.stringify(pooler)).not.toMatch(/db\.host|postgres\.secret|YOUR-PASSWORD/);

    const restricted = createSupabaseTransport({
      projectRef: REF,
      fetch: fakeApi((call) =>
        call.url.endsWith('/network-restrictions') ? json({ config: { dbAllowedCidrs: ['203.0.113.10/32'], dbAllowedCidrsV6: [] } }) : json({ message: 'nope' }, 500),
      ).fetch,
      sleep: async () => undefined,
    });
    expect(await restricted.networkRestrictions()).toMatchObject({ openToAll: false, cidrs: ['203.0.113.10/32'] });
    expect((await restricted.sslEnforcement()).enforced).toBeNull();
    expect((await restricted.pooler()).poolSize).toBeNull();
  });

  it('applyProjectSettings turns the Data API off and SSL on, keeps them on request, and reports refusals instead of throwing', async () => {
    const { api, state } = fakeProjectSettings();
    const log: string[] = [];
    const applied = await applyProjectSettings(api, BUCKETS, (l) => log.push(l));
    expect(applied.dataApi.exposedSchemas).toEqual([]);
    expect(applied.sslEnforcement.enforced).toBe(true);
    expect(state).toEqual({ schemas: '', ssl: true });
    expect(log.some((l) => /Data API turned off/.test(l))).toBe(true);
    expect(log.some((l) => /SSL enforcement turned on/.test(l))).toBe(true);

    state.schemas = 'public';
    state.ssl = false;
    const kept = await applyProjectSettings(api, { ...BUCKETS, dataApi: 'keep', sslEnforcement: 'keep' }, () => undefined);
    expect(state).toEqual({ schemas: 'public', ssl: false });
    expect(kept.dataApi.exposedSchemas).toEqual(['public']);
    expect(kept.sslEnforcement.enforced).toBe(false);

    const refusing: ProjectSettingsApi = {
      ...api,
      setDataApiSchemas: async () => Promise.reject(new ManagementApiError(403, 'Supabase Management API PATCH /postgrest failed (HTTP 403): response not shown')),
      setSslEnforcement: async () => Promise.reject(new ManagementApiError(403, 'Supabase Management API PUT /ssl-enforcement failed (HTTP 403): forbidden')),
    };
    const out: string[] = [];
    const refused = await applyProjectSettings(refusing, BUCKETS, (l) => out.push(l));
    expect(refused.dataApi).toMatchObject({ exposedSchemas: null });
    expect(refused.sslEnforcement.enforced).toBe(false);
    expect(out.join('\n')).toMatch(/could not be turned off/);
    expect(out.join('\n')).toMatch(/could not be turned on/);
  });

  it('runs drizzle through the proxy: rows as arrays for selects, plain rows for execute', async () => {
    const seen: string[] = [];
    const { fetch } = fakeApi((call) => {
      const query = (call.body as { query: string }).query;
      seen.push(query);
      if (query.startsWith('WITH "__ias_q"')) return json([{ row: ['11111111-1111-1111-1111-111111111111', 'owner@example.com'] }], 201);
      return json([{ count: '3' }], 201);
    });
    const t = createSupabaseTransport({ projectRef: REF, fetch });
    const rows = await t.db.select({ id: staffUsers.id, email: staffUsers.email }).from(staffUsers).where(eq(staffUsers.email, "a'b@example.com"));
    expect(rows).toEqual([{ id: '11111111-1111-1111-1111-111111111111', email: 'owner@example.com' }]);
    expect(seen[0]).toContain(`"staff_users"."email" = 'a''b@example.com'`);
    // Through the proxy `execute()` resolves to the row array itself, with node-postgres' `.rows` on it too.
    const raw = (await t.db.execute(sql`select count(*) from staff_users`)) as unknown as Row[] & { rows: Row[] };
    expect([...raw]).toEqual([{ count: '3' }]);
    expect(raw.rows).toEqual([{ count: '3' }]);
    await expect(t.db.transaction(async (tx) => ((await tx.execute(sql`select 1`)) as unknown as Row[]).length)).resolves.toBe(1);
  });
});

// ---------------------------------------------------------------------------
// The whole run against a scratch database
// ---------------------------------------------------------------------------

describe('provisioning a fresh database (pg transport)', () => {
  const name = `ias_provision_test_${randomBytes(4).toString('hex')}`;
  let url: string;
  const log: string[] = [];

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${name}`);
    await admin.end();
    const u = new URL(ADMIN_URL);
    u.pathname = `/${name}`;
    url = u.toString();
  });
  afterAll(async () => {
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  });

  it('applies migrations, guards, data and owners; a second run changes nothing; drizzle migrate is a no-op', async () => {
    const transport = createPgTransport(url);
    try {
      const first = await provision({ transport, owners: OWNERS, teamAppUrl: TEAM_URL, supabase: null, log: (l) => log.push(l) });
      expect(first.ok).toBe(true);
      expect(first.migrations.applied).toEqual(JSON.parse(readFileSync(path.join(migrationsFolder(), 'meta', '_journal.json'), 'utf8')).entries.map((e: { tag: string }) => e.tag));
      expect(first.migrations.hashMismatch).toEqual([]);
      expect(first.guards.triggers.length).toBeGreaterThanOrEqual(6);
      expect(first.settingsCreated).toBe(true);
      expect(first.owners.map((o) => o.status)).toEqual(['created', 'created']);
      expect(first.owners.every((o) => o.link?.startsWith(`${TEAM_URL}/accept-invite#token=`))).toBe(true);
      expect(first.checks.filter((c) => !c.ok)).toEqual([]);
      expect(first.hardening).toBeNull();

      const db = transport.db;
      // Recorded exactly like drizzle: one row per file, hash = sha256 of the file, created_at = journal "when".
      const recorded = await transport.query('select hash, created_at from drizzle.__drizzle_migrations order by created_at');
      const journal = JSON.parse(readFileSync(path.join(migrationsFolder(), 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string; when: number }[] };
      expect(recorded.map((r) => Number(r.created_at))).toEqual(journal.entries.map((e) => e.when));
      for (const [i, entry] of journal.entries.entries()) {
        expect(recorded[i]!.hash).toBe(sha256Hex(readFileSync(path.join(migrationsFolder(), `${entry.tag}.sql`), 'utf8')));
      }
      // Owners: active, role owner, no password, English by default, invite token stored as sha256, audited.
      const owners = await db.select().from(staffUsers);
      expect(owners.map((o) => [o.email, o.role, o.active, o.passwordHash, o.language])).toEqual([
        ['owner.one@example.com', 'owner', true, null, 'en'],
        ['owner.two@example.com', 'owner', true, null, 'en'],
      ]);
      expect(first.priceBookRefresh).toBeNull();
      const tokens = await db.select().from(actionTokens);
      expect(tokens.map((t) => t.tokenHash).sort()).toEqual(first.owners.map((o) => sha256Hex(tokenOf(o.link!))).sort());
      expect(tokens.every((t) => t.purpose === 'staff_invite' && t.consumedAt === null && t.expiresAt.getTime() - Date.now() > 71 * 3600 * 1000)).toBe(true);
      expect((await db.select().from(auditLog).where(eq(auditLog.action, 'staff.created'))).map((a) => a.metadata)).toEqual([
        { role: 'owner', via: 'provision' },
        { role: 'owner', via: 'provision' },
      ]);
      const priceBookCount = (await db.select({ n: sql<number>`count(*)::int` }).from(priceBookItems))[0]!.n;
      expect(priceBookCount).toBeGreaterThan(0);

      // Second run: nothing changes (no new tokens, no new audit rows, same migrations).
      const auditBefore = (await db.select({ n: sql<number>`count(*)::int` }).from(auditLog))[0]!.n;
      const second = await provision({ transport, owners: OWNERS, teamAppUrl: TEAM_URL, supabase: null });
      expect(second.ok).toBe(true);
      expect(second.migrations).toMatchObject({ applied: [], alreadyApplied: first.migrations.applied, hashMismatch: [] });
      expect(second.settingsCreated).toBe(false);
      expect(second.owners.map((o) => o.status)).toEqual(['invite_pending', 'invite_pending']);
      expect(second.owners.every((o) => o.link === undefined && o.expiresAt instanceof Date)).toBe(true);
      expect(await db.select().from(actionTokens)).toHaveLength(2);
      expect((await db.select({ n: sql<number>`count(*)::int` }).from(auditLog))[0]!.n).toBe(auditBefore);
      expect((await db.select({ n: sql<number>`count(*)::int` }).from(priceBookItems))[0]!.n).toBe(priceBookCount);

      // drizzle-orm's own migrator finds nothing to do.
      const handle = createDb(url, { max: 1 });
      try {
        await migrate(handle.db, { migrationsFolder: migrationsFolder() });
      } finally {
        await handle.close();
      }
      expect(await transport.query('select count(*)::int as n from drizzle.__drizzle_migrations')).toEqual([{ n: journal.entries.length }]);

      // --reissue-invites voids the pending link and issues a new one.
      const third = await provision({ transport, owners: [OWNERS[0]!], teamAppUrl: TEAM_URL, supabase: null, reissueInvites: true });
      expect(third.owners[0]!.status).toBe('invite_reissued');
      expect(third.owners[0]!.link).toMatch(/#token=/);
      const after = await db.select().from(actionTokens).where(eq(actionTokens.staffUserId, third.owners[0]!.staffId));
      expect(after.filter((t) => t.consumedAt === null)).toHaveLength(1);
      expect(after.find((t) => t.consumedAt === null)!.tokenHash).toBe(sha256Hex(tokenOf(third.owners[0]!.link!)));
      expect(log.some((l) => l.includes('Database ready.'))).toBe(true);
      expect(log.join('\n')).not.toContain('#token=');
    } finally {
      await transport.close();
    }
  });

  it('hardening is harmless on plain Postgres and the proxy path works against a real server', async () => {
    const transport = createPgTransport(url);
    try {
      await transport.batch('CREATE SCHEMA IF NOT EXISTS ias_probe; CREATE TABLE IF NOT EXISTS ias_probe.t (id int);');
      const lines: string[] = [];
      const result = await hardenSupabase(transport, { filesBucket: 'ias-files', backupsBucket: 'ias-backups' }, (l) => lines.push(l));
      expect(result.rlsTables).toBe(schemaTableNames().length);
      expect(result.revokedFrom).toEqual(['PUBLIC']);
      expect(result.buckets).toEqual([]);
      expect(result.droppedSchemas).toEqual(['ias_probe']);
      expect(await transport.query(`SELECT to_regnamespace('ias_probe') IS NULL AS gone`)).toEqual([{ gone: true }]);
      // Without superuser rights (the local dev role) the RLS event trigger is skipped and leaves no
      // function behind; with them (CI's service container, Supabase's postgres) it is installed.
      const [{ su: superuser }] = (await transport.query(`SELECT rolsuper AS su FROM pg_roles WHERE rolname = current_user`)) as [{ su: boolean }];
      expect(result.rlsEventTrigger).toBe(superuser ? 'present' : 'unavailable');
      expect(await transport.query(`SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'ias_rls_auto_enable'`)).toEqual([{ n: superuser ? 1 : 0 }]);
      expect(await transport.query(`SELECT count(*)::int AS n FROM pg_event_trigger WHERE evtname = 'ias_ensure_rls'`)).toEqual([{ n: superuser ? 1 : 0 }]);
      // PUBLIC lost USAGE on public and drizzle and EXECUTE on the guard functions; the owner keeps everything.
      const [acl] = await transport.query(`SELECT nspacl::text AS acl FROM pg_namespace WHERE nspname = 'public'`);
      expect(String(acl!.acl)).not.toMatch(/[{,]=U/);
      expect(await transport.query(`SELECT bool_or(has_function_privilege('pg_signal_backend', p.oid, 'EXECUTE')) AS any FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace`)).toEqual([{ any: false }]);
      expect(await transport.query(`SELECT has_schema_privilege('pg_signal_backend', 'public', 'USAGE') AS usage`)).toEqual([{ usage: false }]);
      expect(await transport.query(`SELECT count(*)::int AS n FROM customers`)).toEqual([{ n: 0 }]);
      expect(revokeStatements(['PUBLIC', 'anon']).join('\n')).toContain('REVOKE ALL ON SCHEMA public FROM PUBLIC, anon;');
      // A second run changes nothing and reports the same.
      const rerun = await hardenSupabase(transport, { filesBucket: 'ias-files', backupsBucket: 'ias-backups' }, () => undefined);
      expect(rerun.droppedSchemas).toEqual([]);
      expect(lines.some((l) => /dropped leftover schema/.test(l))).toBe(true);
      await expect(hardenSupabase(transport, { filesBucket: 'Bad Name', backupsBucket: 'x' }, () => undefined)).rejects.toThrow(/bucket name/);

      // The same drizzle code the Management API transport runs, with parameters inlined and JSON rows, on a real Postgres.
      const proxy = createProxyDb((text, params) => transport.query(params.length ? inlineParams(text, params) : text));
      const owner = { name: "Proxy O'Connor", email: 'proxy.owner@example.com' };
      const created = await ensureOwners(proxy, { owners: [owner], language: 'en', teamAppUrl: TEAM_URL }, () => undefined);
      expect(created[0]!.status).toBe('created');
      const [row] = await transport.db.select().from(staffUsers).where(eq(staffUsers.email, owner.email));
      expect(row).toMatchObject({ name: "Proxy O'Connor", role: 'owner', language: 'en', active: true });
      expect(row!.invitedAt).toBeInstanceOf(Date);
      const [viaProxy] = await proxy.select({ id: staffUsers.id, invitedAt: staffUsers.invitedAt, codes: staffUsers.recoveryCodeHashes }).from(staffUsers).where(eq(staffUsers.id, row!.id));
      expect(viaProxy).toEqual({ id: row!.id, invitedAt: row!.invitedAt, codes: null });
      const again = await ensureOwners(proxy, { owners: [owner], language: 'en', teamAppUrl: TEAM_URL }, () => undefined);
      expect(again[0]!.status).toBe('invite_pending');
    } finally {
      await transport.close();
    }
  });

  it('verifies the project settings: Data API off and SSL on pass, kept ones warn, refusals fail, the open network and the pooler inform', async () => {
    const transport = createPgTransport(url);
    try {
      const verifyWith = async (supabase: typeof BUCKETS & { dataApi?: 'off' | 'keep'; sslEnforcement?: 'on' | 'keep' }, api: ProjectSettingsApi) => {
        const project = await applyProjectSettings(api, supabase, () => undefined);
        return Object.fromEntries((await verify(transport, { guards: { triggers: [], constraints: [] }, migrationsFolder: migrationsFolder(), owners: [], supabase, project })).map((c) => [c.name, c]));
      };
      const applied = await verifyWith(BUCKETS, fakeProjectSettings().api);
      expect(applied['Data API']).toMatchObject({ ok: true, warning: false });
      expect(applied['SSL enforcement']).toMatchObject({ ok: true, warning: false });
      expect(applied['network restrictions']).toMatchObject({ ok: false, warning: true });
      expect(applied['network restrictions']!.detail).toMatch(/go-live/);
      expect(applied['connection pooler']).toMatchObject({ ok: true, warning: true });
      expect(applied['connection pooler']!.detail).toMatch(/API \(5\) \+ worker \(4\)/);
      // Installed when the role may own event triggers (CI, Supabase), otherwise a warning.
      const [{ su: superuser }] = (await transport.query(`SELECT rolsuper AS su FROM pg_roles WHERE rolname = current_user`)) as [{ su: boolean }];
      expect(applied['RLS event trigger']).toMatchObject(superuser ? { ok: true } : { ok: false, warning: true });
      expect(applied['schemas']).toMatchObject({ ok: true });
      expect(applied['Data API roles without privileges']).toMatchObject({ ok: true });

      const kept = await verifyWith({ ...BUCKETS, dataApi: 'keep', sslEnforcement: 'keep' }, fakeProjectSettings().api);
      expect(kept['Data API']).toMatchObject({ ok: false, warning: true });
      expect(kept['SSL enforcement']).toMatchObject({ ok: false, warning: true });

      const refusing: ProjectSettingsApi = {
        ...fakeProjectSettings().api,
        setDataApiSchemas: async () => Promise.reject(new ManagementApiError(403, 'refused')),
        setSslEnforcement: async () => Promise.reject(new ManagementApiError(403, 'refused')),
      };
      const failed = await verifyWith(BUCKETS, refusing);
      expect(failed['Data API']).toMatchObject({ ok: false, warning: false });
      expect(failed['SSL enforcement']).toMatchObject({ ok: false, warning: false });

      // A schema that is not in the repository is reported.
      await transport.batch('CREATE SCHEMA IF NOT EXISTS stray_schema');
      const stray = Object.fromEntries((await verify(transport, { guards: { triggers: [], constraints: [] }, migrationsFolder: migrationsFolder(), owners: [], supabase: null })).map((c) => [c.name, c]));
      expect(stray['schemas']).toMatchObject({ ok: false, warning: true, detail: 'not in the repository: stray_schema' });
      await transport.batch('DROP SCHEMA stray_schema');
    } finally {
      await transport.close();
    }
  });

  it('--refresh-pricebook re-imports the Housecall list from the files; without it the owner edits are kept', async () => {
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    const refreshDb = `${name}_refresh`;
    await admin.query(`CREATE DATABASE ${refreshDb}`);
    const u = new URL(ADMIN_URL);
    u.pathname = `/${refreshDb}`;
    const transport = createPgTransport(u.toString());
    const byRef = async (ref: string) => (await transport.db.select().from(priceBookItems).where(eq(priceBookItems.externalRef, ref)))[0];
    const fixtures = housecallFixtureDir();
    try {
      await withPricebookDir(fixtures, async () => {
        const out: string[] = [];
        const first = await provision({ transport, owners: OWNERS, teamAppUrl: TEAM_URL, supabase: null, log: (l) => out.push(l) });
        expect(first.ok).toBe(true);
        expect(first.priceBookRefresh).toBeNull();
        expect((await transport.db.select({ language: staffUsers.language }).from(staffUsers)).map((o) => o.language)).toEqual(['en', 'en']);
        const blower = (await byRef('olit_prov_1'))!;
        expect(blower).toMatchObject({ code: 'S-0077', unitPriceCents: 90_950, unitCostCents: 19_632, taxable: false, active: true, nameEs: 'Cambio de motor del soplador' });

        // The owner edits the item in the app; a plain re-run keeps every edit.
        await transport.db.update(priceBookItems).set({ unitPriceCents: 99_900, active: false, nameEs: 'Mi nombre' }).where(eq(priceBookItems.id, blower.id));
        const second = await provision({ transport, owners: OWNERS, teamAppUrl: TEAM_URL, supabase: null });
        expect(second.ok).toBe(true);
        expect(second.priceBookRefresh).toBeNull();
        expect(await byRef('olit_prov_1')).toMatchObject({ unitPriceCents: 99_900, active: false, nameEs: 'Mi nombre' });

        // --refresh-pricebook puts the files back in charge.
        const third = await provision({ transport, owners: OWNERS, teamAppUrl: TEAM_URL, supabase: null, refreshPriceBook: true, log: (l) => out.push(l) });
        expect(third.ok).toBe(true);
        expect(third.priceBookRefresh).toMatchObject({ missingFiles: false, inserted: 0, updated: 2, skipped: 0 });
        expect(await byRef('olit_prov_1')).toMatchObject({ code: 'S-0077', unitPriceCents: 90_950, active: true, nameEs: 'Cambio de motor del soplador' });
        expect(await byRef('pbmat_prov_1')).toMatchObject({ code: 'M-0001', category: 'material', partNumber: 'PRCFD455A' });
        expect(out.some((l) => /refreshing the price book from the Housecall Pro exports/.test(l))).toBe(true);
        expect(out.some((l) => /2 refreshed/.test(l))).toBe(true);
      });

      // Without the export files the flag is an error (nothing would be refreshed); the CLI exits 1 and says why.
      const empty = mkdtempSync(path.join(tmpdir(), 'ias-provision-empty-'));
      await withPricebookDir(empty, async () => {
        await expect(provision({ transport, owners: OWNERS, teamAppUrl: TEAM_URL, supabase: null, refreshPriceBook: true })).rejects.toThrow(
          /--refresh-pricebook needs the Housecall Pro exports/,
        );
        const err: string[] = [];
        const code = await main(['--via', 'pg', '--database-url', u.toString(), '--refresh-pricebook', '--owner', 'CLI Owner <cli.owner@example.com>'], {
          out: () => undefined,
          err: (l) => err.push(l),
          env: {},
        });
        expect(code).toBe(1);
        expect(err.join('\n')).toMatch(/Housecall Pro exports/);
        // The price kept its value from the files: the failed run changed nothing.
        expect(await byRef('olit_prov_1')).toMatchObject({ unitPriceCents: 90_950 });
      });
    } finally {
      await transport.close();
      await admin.query(`DROP DATABASE IF EXISTS ${refreshDb} WITH (FORCE)`);
      await admin.end();
    }
  });

  it('the command line writes the invite links to a file and keeps them out of the output', async () => {
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    const cliDb = `${name}_cli`;
    await admin.query(`CREATE DATABASE ${cliDb}`);
    try {
      const u = new URL(ADMIN_URL);
      u.pathname = `/${cliDb}`;
      const out: string[] = [];
      const err: string[] = [];
      const file = path.join(mkdtempSync(path.join(tmpdir(), 'ias-invites-')), 'invites.txt');
      const code = await main(
        ['--via', 'pg', '--database-url', u.toString(), '--owner', 'CLI Owner <cli.owner@example.com>', '--invites-file', file, '--team-app-url', TEAM_URL, '--language', 'en'],
        { out: (l) => out.push(l), err: (l) => err.push(l), env: {} },
      );
      expect(err).toEqual([]);
      expect(code).toBe(0);
      const text = out.join('\n');
      expect(text).toContain('Database ready.');
      expect(text).not.toContain('#token=');
      expect(readFileSync(file, 'utf8')).toMatch(new RegExp(`^CLI Owner <cli.owner@example.com>: ${TEAM_URL}/accept-invite#token=[A-Za-z0-9_-]+ `));

      expect(await main(['--via', 'pg', '--owner', 'Nobody'], { out: () => undefined, err: (l) => err.push(l), env: {} })).toBe(1);
      expect(err.join('\n')).toMatch(/Name <email>/);
      expect(await main(['--bogus'], { out: () => undefined, err: () => undefined, env: {} })).toBe(2);
      expect(await main(['--via', 'supabase'], { out: () => undefined, err: (l) => err.push(l), env: {} })).toBe(1);
      expect(err.join('\n')).toMatch(/--project/);
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS ${cliDb} WITH (FORCE)`);
      await admin.end();
    }
  });
});
