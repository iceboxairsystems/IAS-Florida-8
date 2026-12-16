/**
 * PostgreSQL connection pool + Drizzle.
 *
 * TLS follows `sslmode` in DATABASE_URL (libpq's names), decided here instead
 * of by node-postgres, which would otherwise demand a trusted certificate even
 * for `sslmode=require`:
 *
 *   (none) / disable   plain TCP (local development)
 *   require, prefer    encrypted, server certificate NOT verified (a warning is logged once).
 *                      The Supabase poolers present a certificate from Supabase's own CA, so
 *                      this is the practical setting without the CA file.
 *   verify-ca          encrypted, certificate chain verified against DATABASE_SSL_CA (or the system CAs)
 *   verify-full        verify-ca + host name check: the recommended production setting once
 *                      DATABASE_SSL_CA holds the provider's CA certificate (PEM, or base64 of it)
 *
 * Works with a direct connection and with Supabase's session pooler (port 5432).
 * The transaction pooler (6543) is not supported: the worker relies on
 * session-level advisory locks and `SET` (see docs/OPERATIONS.md).
 */
import { readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;
/** A transaction handle has the same query API as the database. */
export type DbOrTx = Database | Parameters<Parameters<Database['transaction']>[0]>[0];

export interface DbHandle {
  db: Database;
  pool: pg.Pool;
  close(): Promise<void>;
}

export interface DbOptions {
  max?: number;
  /** CA certificate(s) in PEM, or base64 of the PEM. Default: DATABASE_SSL_CA. */
  sslCa?: string;
  /** Per-statement timeout, set on every new connection (default 30 s). */
  statementTimeoutMs?: number;
}

export type SslMode = 'disable' | 'prefer' | 'require' | 'no-verify' | 'verify-ca' | 'verify-full';
const SSL_MODES: readonly SslMode[] = ['disable', 'prefer', 'require', 'no-verify', 'verify-ca', 'verify-full'];

export interface ConnectionSettings {
  /** The URL without the ssl* parameters (node-postgres would re-apply them over `ssl`). */
  connectionString: string;
  /** undefined = leave node-postgres' default (no TLS unless PGSSLMODE says so). */
  ssl: ConnectionOptions | false | undefined;
  sslMode: SslMode | null;
  /** True when the connection is encrypted but the server is not authenticated. */
  unverified: boolean;
  host: string;
}

/** DATABASE_SSL_CA as PEM text (it may be given as the PEM itself or base64 of it). */
export function decodePem(value: string): string {
  const text = value.trim();
  if (text.startsWith('-----BEGIN')) return text;
  return Buffer.from(text, 'base64').toString('utf8');
}

/**
 * Splits `sslmode` (and the libpq ssl file parameters) out of a connection URL
 * into node-postgres `ssl` options. Exported for tests and the provisioning tool.
 */
export function connectionSettings(url: string, options: Pick<DbOptions, 'sslCa'> = {}): ConnectionSettings {
  const parsed = new URL(url);
  const rawMode = parsed.searchParams.get('sslmode');
  if (rawMode !== null && !SSL_MODES.includes(rawMode as SslMode)) {
    throw new Error(`DATABASE_URL: unknown sslmode "${rawMode}" (use disable, require, verify-ca or verify-full)`);
  }
  const sslMode = rawMode as SslMode | null;
  const rootCertFile = parsed.searchParams.get('sslrootcert');
  for (const param of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) parsed.searchParams.delete(param);

  const caSource = options.sslCa ?? process.env.DATABASE_SSL_CA;
  const ca = caSource?.trim() ? decodePem(caSource) : rootCertFile ? readFileSync(rootCertFile, 'utf8') : undefined;

  let ssl: ConnectionSettings['ssl'];
  let unverified = false;
  switch (sslMode) {
    case null:
      ssl = undefined;
      break;
    case 'disable':
      ssl = false;
      break;
    case 'prefer':
    case 'require':
    case 'no-verify':
      ssl = { rejectUnauthorized: false };
      unverified = true;
      break;
    case 'verify-ca':
      ssl = { rejectUnauthorized: true, ...(ca ? { ca } : {}), checkServerIdentity: () => undefined };
      break;
    case 'verify-full':
      ssl = { rejectUnauthorized: true, ...(ca ? { ca } : {}), servername: parsed.hostname };
      break;
  }
  return { connectionString: parsed.toString(), ssl, sslMode, unverified, host: parsed.hostname };
}

let warnedUnverifiedTls = false;

/**
 * A client that sets the statement timeout right after connecting, before the
 * pool hands it out: a plain `SET` works through connection poolers in session
 * mode (Supabase's Supavisor), where startup parameters may be dropped.
 */
type ConnectCallback = ((err: Error) => void) | ((err: null, client: pg.Client) => void);

/** The `SET` run on every new connection; the value is checked so no NaN or negative number reaches SQL. */
export function statementTimeoutSql(statementTimeoutMs: number): string {
  if (!Number.isInteger(statementTimeoutMs) || statementTimeoutMs < 0) {
    throw new Error(`statementTimeoutMs must be a whole number of milliseconds (0 = no limit), got ${String(statementTimeoutMs)}`);
  }
  return `SET statement_timeout = ${statementTimeoutMs}`;
}

function sessionClientClass(statementTimeoutMs: number): typeof pg.Client {
  const setTimeoutSql = statementTimeoutSql(statementTimeoutMs);
  return class SessionClient extends pg.Client {
    override connect(): Promise<this>;
    override connect(callback: ConnectCallback): void;
    override connect(callback?: ConnectCallback): Promise<this> | void {
      if (!callback) {
        return new Promise<this>((resolve, reject) => this.connect((err: Error | null) => (err ? reject(err) : resolve(this))));
      }
      const done = callback as (err: Error | null, client?: pg.Client) => void;
      super.connect((err: Error | null) => {
        if (err) return done(err);
        super
          .query(setTimeoutSql)
          .then(() => done(null, this))
          .catch((setErr: Error) => {
            // The socket is open but the pool treats a connect error as "no client": close it here.
            super
              .end()
              .catch(() => undefined)
              .finally(() => done(setErr));
          });
      });
    }
  };
}

export function createDb(url: string, options: DbOptions = {}): DbHandle {
  const settings = connectionSettings(url, options);
  if (settings.unverified && !warnedUnverifiedTls) {
    warnedUnverifiedTls = true;
    console.warn(
      `[db] DATABASE_URL uses sslmode=${settings.sslMode}: the connection to ${settings.host} is encrypted but the server certificate is not verified. ` +
        'Use sslmode=verify-full with DATABASE_SSL_CA (the provider\'s CA certificate) to authenticate the server.',
    );
  }
  const pool = new pg.Pool({
    Client: sessionClientClass(options.statementTimeoutMs ?? 30_000),
    connectionString: settings.connectionString,
    ...(settings.ssl !== undefined ? { ssl: settings.ssl } : {}),
    max: options.max ?? 10,
    idleTimeoutMillis: 30_000,
    // Fail fast instead of hanging requests when the database is unreachable.
    connectionTimeoutMillis: 10_000,
    application_name: 'ias-api',
  });
  const db = drizzle(pool, { schema, casing: 'snake_case' });
  return { db, pool, close: () => pool.end() };
}

export { schema };
