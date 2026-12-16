/**
 * Environment configuration, validated at startup. The process refuses to
 * start in production when a required secret is missing or weak.
 */
import { z } from 'zod';
import { demoStartupProblems } from './lib/demo-policy';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

/**
 * Connection budget on Supabase's session pooler (Supavisor, port 5432): every client connection holds
 * one server connection, and the pool per user/database is 15 on the Nano and Micro tiers. API 5 +
 * worker 4 = 9 in steady state; a deploy overlap (old API 5 + new API 5 + worker 4 + migration 1 = 15)
 * still fits, and a `db:provision --via pg` run (2) fits next to the steady state.
 */
export const DEFAULT_API_POOL_MAX = 5;
export const DEFAULT_WORKER_POOL_MAX = 4;

/** 32 random bytes, base64. Generate with: openssl rand -base64 32 */
const key32 = z
  .string()
  .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes encoded as base64 (openssl rand -base64 32)');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  /**
   * Interface to listen on. Outside production the default is the loopback interface only, so a
   * developer or demo machine never exposes the API (demo accounts, relaxed limits) to its network.
   * Containers and Render set HOST=0.0.0.0 explicitly (infra/Dockerfile); production defaults to it.
   */
  HOST: z.string().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Number of proxies in front of the API (load balancer = 1). Needed for real client IPs. */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),

  DATABASE_URL: z.string().url(),
  /** API connections (DEFAULT_API_POOL_MAX); see docs/OPERATIONS.md, "Connection budget". */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).default(DEFAULT_API_POOL_MAX),
  /** Worker connections (DEFAULT_WORKER_POOL_MAX): two tasks at a time, each with its lock connection plus one for queries. */
  WORKER_POOL_MAX: z.coerce.number().int().min(2).default(DEFAULT_WORKER_POOL_MAX),

  /** AES-256-GCM key for secrets stored in the database (TOTP secrets). */
  APP_ENCRYPTION_KEY: key32,
  /** HMAC key for one-time codes and other keyed hashes. */
  APP_HMAC_KEY: key32,

  /** Allowed browser origins, comma-separated. Capacitor apps use capacitor://localhost and https://localhost. */
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173,http://localhost:5174,http://localhost:5175,http://127.0.0.1:5173,http://127.0.0.1:5174,http://127.0.0.1:5175')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  PUBLIC_CLIENT_APP_URL: z.string().url().default('http://localhost:5173'),
  PUBLIC_TEAM_APP_URL: z.string().url().default('http://localhost:5174'),
  /** Secure cookies (HTTPS only). Always true in production. */
  COOKIE_SECURE: bool.optional(),
  /**
   * Two-step verification required for owners and dispatchers. Always true in production;
   * the local demo launcher sets it to false so the demo accounts sign in with the password alone.
   */
  MFA_ENFORCED: bool.prefault('true'),
  /**
   * Local demo only: request-code and register answer with the sign-in code, so the client app
   * signs customers in with the phone number alone. Refused in production.
   */
  DEMO_SIGN_IN_WITHOUT_CODE: bool.prefault('false'),
  /**
   * Hosted preview for the team (demo data, console providers, customers sign in with the phone alone,
   * no two-step, no payments). With NODE_ENV=production it keeps every other production check
   * (HTTPS origins, secure cookies, distinct keys) and relaxes only what a preview needs.
   * Never set it on the real deployment.
   */
  IAS_PREVIEW: bool.prefault('false'),
  /**
   * Private hosted demo (IAS_PREVIEW=true; docs/OPERATIONS.md section 3b). The access code of the gate
   * in front of every page, asset and API route (plugins/demo-gate.ts): 12+ characters, required with
   * IAS_PREVIEW=true; the server refuses to start without it (lib/demo-policy.ts).
   */
  DEMO_GATE_SECRET: optionalEnv(z.string()),
  /** Password of the four demo staff accounts (db/seed.ts via migrate.js): required where the demo is seeded, staff password policy. */
  SEED_DEMO_PASSWORD: optionalEnv(z.string()),
  /** Serve one web app's build at "/" next to the API (plugins/demo-static.ts): "team" or "client". */
  DEMO_SERVE_APP: optionalEnv(z.enum(['team', 'client'])),
  /** Folder of that build; default apps/<app>/dist under the working directory. */
  DEMO_STATIC_DIR: optionalEnv(z.string()),

  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PUBLISHABLE_KEY: z.string().optional(),
  /** Stripe Price id for Deep Freeze ($49/month). */
  STRIPE_PRICE_DEEP_FREEZE: z.string().optional(),

  /** "console" logs messages instead of sending them (development). */
  SMS_PROVIDER: z.enum(['console', 'twilio']).default('console'),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_MESSAGING_SERVICE_SID: z.string().optional(),
  TWILIO_FROM_NUMBER: z.string().optional(),

  EMAIL_PROVIDER: z.enum(['console', 'smtp']).default('console'),
  /** smtps://user:pass@smtp.example.com:465 */
  SMTP_URL: z.string().optional(),
  EMAIL_FROM: z.string().default('IAS Florida <no-reply@iasflorida.com>'),

  /** Files: "local" (development), "s3" (any S3-compatible bucket, e.g. Cloudflare R2) or "supabase" (Supabase Storage). */
  /** database: hosted demo only (lib/storage.ts); refused outside IAS_PREVIEW. */
  STORAGE_DRIVER: z.enum(['local', 's3', 'supabase', 'database']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('./.local/uploads'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  /** Supabase project URL (https://<ref>.supabase.co) and service_role key (Project Settings → API). Storage driver "supabase". */
  SUPABASE_URL: optionalEnv(z.string().url()),
  SUPABASE_SERVICE_ROLE_KEY: optionalEnv(z.string()),
  /** Private buckets created by `npm run db:provision`: photos/signatures/PDFs, and encrypted backups. */
  SUPABASE_FILES_BUCKET: z.string().default('ias-files'),
  SUPABASE_BACKUPS_BUCKET: z.string().default('ias-backups'),
  /** CA certificate (PEM, or base64 of it) that signed the database server's certificate: DATABASE_URL with sslmode=verify-full. */
  DATABASE_SSL_CA: optionalEnv(z.string()),

  /** Backups: separate bucket/prefix and a separate encryption key. */
  BACKUP_S3_BUCKET: z.string().optional(),
  BACKUP_ENCRYPTION_KEY: key32.optional(),
  BACKUP_RETENTION_DAYS: z.coerce.number().int().min(1).default(35),

  /** Seed the first owner account on an empty database. */
  BOOTSTRAP_OWNER_EMAIL: z.string().email().optional(),
  BOOTSTRAP_OWNER_NAME: z.string().optional(),

  // --- Messages, push and operations (all optional; see docs/OPERATIONS.md). Empty values count as unset. ---
  /** Public base URL of this API as Twilio calls it, e.g. https://api.iasflorida.com. Required to verify Twilio webhook signatures. */
  PUBLIC_API_URL: optionalEnv(z.string().url()),
  /** Push notifications: "off" (default), "console" (log only, development) or "native" (APNs + Firebase with the keys below). */
  PUSH_PROVIDER: optionalEnv(z.enum(['off', 'console', 'native'])),
  /** Apple Push token auth: Key ID and Team ID from developer.apple.com and the .p8 key (PEM text or base64 of it). */
  APNS_KEY_ID: optionalEnv(z.string()),
  APNS_TEAM_ID: optionalEnv(z.string()),
  APNS_PRIVATE_KEY: optionalEnv(z.string()),
  /** Bundle ids of the two iPhone apps (the APNs "topic"). */
  APNS_CLIENT_BUNDLE_ID: optionalEnv(z.string()),
  APNS_TEAM_BUNDLE_ID: optionalEnv(z.string()),
  /** "true" only for development builds installed from Xcode (APNs sandbox). */
  APNS_SANDBOX: optionalEnv(bool),
  /** Firebase Cloud Messaging (Android): service-account JSON, or base64 of it. */
  FCM_SERVICE_ACCOUNT_JSON: optionalEnv(z.string()),
  /** Keys limited to the backup bucket; fall back to S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY. */
  BACKUP_S3_ACCESS_KEY_ID: optionalEnv(z.string()),
  BACKUP_S3_SECRET_ACCESS_KEY: optionalEnv(z.string()),
  /** Monitoring URL pinged after each successful backup (Healthchecks.io style); "/fail" is appended on failure. */
  BACKUP_HEARTBEAT_URL: optionalEnv(z.string().url()),
  /** Folder with pg_dump/pg_restore (same major version as the database, or newer). Default: from PATH. */
  PG_BIN_DIR: optionalEnv(z.string()),
});

/** Optional variable where an empty value (VAR=) means "not set". */
function optionalEnv<T extends z.ZodType>(inner: T) {
  return z.preprocess((value) => (value === '' ? undefined : value), inner.optional());
}

export type AppConfig = z.infer<typeof schema> & { COOKIE_SECURE: boolean; HOST: string };

/** Interface the API listens on when HOST is not set: every interface in production, loopback elsewhere. */
export function defaultHost(nodeEnv: z.infer<typeof schema>['NODE_ENV']): string {
  return nodeEnv === 'production' ? '0.0.0.0' : '127.0.0.1';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // Treat empty values (e.g. "STRIPE_SECRET_KEY=" copied from .env.example) as not set.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined && value.trim() !== ''));
  const parsed = schema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const config = parsed.data;
  const production = config.NODE_ENV === 'production';
  // A hosted preview (IAS_PREVIEW) runs without payments, real messages, two-step verification and codes.
  const preview = config.IAS_PREVIEW;
  if (!preview && config.STORAGE_DRIVER === 'database') {
    throw new Error('STORAGE_DRIVER=database is only for the private hosted demo (IAS_PREVIEW=true)');
  }
  if (preview) {
    // Never an open demo by accident: the gate code must exist and be long enough (the demo password is
    // checked where the demo accounts are created: migrate.js on the service that seeds).
    const problems = demoStartupProblems(config);
    if (problems.length) throw new Error(`The hosted demo (IAS_PREVIEW=true) cannot start:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
  if (production) {
    const missing: string[] = [];
    if (!preview && (!config.STRIPE_SECRET_KEY)) missing.push('STRIPE_SECRET_KEY');
    if (!preview && (!config.STRIPE_WEBHOOK_SECRET)) missing.push('STRIPE_WEBHOOK_SECRET');
    if (!preview && (config.SMS_PROVIDER === 'console')) missing.push('SMS_PROVIDER=twilio');
    if (!preview && (config.EMAIL_PROVIDER === 'console')) missing.push('EMAIL_PROVIDER=smtp');
    if (!preview && (config.STORAGE_DRIVER === 'local' || config.STORAGE_DRIVER === 'database')) missing.push('STORAGE_DRIVER=s3 or supabase');
    if (config.STORAGE_DRIVER === 'supabase') {
      if (!config.SUPABASE_URL) missing.push('SUPABASE_URL');
      else if (!config.SUPABASE_URL.startsWith('https://')) missing.push('SUPABASE_URL (must be an https:// URL)');
      if (!config.SUPABASE_SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY');
    }
    if (config.APP_ENCRYPTION_KEY === config.APP_HMAC_KEY) missing.push('APP_HMAC_KEY (must differ from APP_ENCRYPTION_KEY)');
    // Session cookies and CSRF checks rely on HTTPS origins; the development defaults are http://localhost.
    if (config.COOKIE_SECURE === false) missing.push('COOKIE_SECURE (cannot be false in production)');
    // The demo switches weaken sign-in on purpose: only a local development/test process or the
    // hosted preview (IAS_PREVIEW, demo data only) may run with them.
    if (!preview && config.MFA_ENFORCED === false) missing.push('MFA_ENFORCED (cannot be false in production; demo only)');
    if (!preview && config.DEMO_SIGN_IN_WITHOUT_CODE) missing.push('DEMO_SIGN_IN_WITHOUT_CODE (cannot be true in production; demo only)');
    const insecureOrigins = config.CORS_ORIGINS.filter((o) => o !== 'capacitor://localhost' && !o.startsWith('https://'));
    if (insecureOrigins.length) {
      missing.push(`CORS_ORIGINS (only https:// origins and capacitor://localhost; not ${insecureOrigins.join(', ')})`);
    }
    for (const key of ['PUBLIC_CLIENT_APP_URL', 'PUBLIC_TEAM_APP_URL'] as const) {
      if (!config[key].startsWith('https://')) missing.push(`${key} (must be an https:// URL)`);
    }
    if (missing.length) throw new Error(`Production configuration incomplete: ${missing.join(', ')}`);
  }
  return {
    ...config,
    COOKIE_SECURE: config.COOKIE_SECURE ?? production,
    HOST: config.HOST ?? defaultHost(config.NODE_ENV),
  };
}
