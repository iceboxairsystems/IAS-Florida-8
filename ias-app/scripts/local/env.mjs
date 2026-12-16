/**
 * Environment files for `npm run local`: reads and writes apps/api/.env (the
 * two application keys live there) and apps/api/.env.supabase (the production
 * credentials, entered once), and composes the environment the API gets.
 */
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** KEY=VALUE lines; quotes are removed, comments and blank lines ignored (like Node's --env-file). */
export function parseDotenv(text) {
  const result = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    const quoted =
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2);
    if (quoted) value = value.slice(1, -1);
    else {
      const comment = value.indexOf(' #');
      if (comment >= 0) value = value.slice(0, comment).trim();
    }
    result[match[1]] = value;
  }
  return result;
}

export function readEnvFile(file) {
  return existsSync(file) ? parseDotenv(readFileSync(file, 'utf8')) : {};
}

/** 32 random bytes in base64: what APP_ENCRYPTION_KEY and APP_HMAC_KEY must be (openssl rand -base64 32). */
export const newKey = () => randomBytes(32).toString('base64');
export const isKey32 = (value) =>
  typeof value === 'string' && value.length > 0 && Buffer.from(value, 'base64').length === 32;

/** Sets KEY=VALUE lines in a .env text: replaces existing lines (even empty ones), appends the rest. */
export function setEnvValues(text, values) {
  const lines = String(text).split(/\r?\n/);
  const pending = new Map(Object.entries(values));
  const updated = lines.map((line) => {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (!match || !pending.has(match[1])) return line;
    const key = match[1];
    const value = pending.get(key);
    pending.delete(key);
    return `${key}=${value}`;
  });
  while (updated.length && updated[updated.length - 1] === '') updated.pop();
  for (const [key, value] of pending) updated.push(`${key}=${value}`);
  return `${updated.join('\n')}\n`;
}

function writePrivate(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* Windows: no POSIX modes */
  }
}

const API_ENV_TEMPLATE = (
  keys,
) => `# apps/api/.env — created by \`npm run local\`. Private: never commit this file.
# Creado por \`npm run local\`. Privado: nunca lo subas a git.
NODE_ENV=development
PORT=4000
LOG_LEVEL=info
# \`npm run local\` uses its own embedded database and ignores this line; it is for \`npm run dev:api\` with \`npm run db:start\`.
DATABASE_URL=postgres://ias:ias_dev_password@127.0.0.1:54329/ias

# Application keys (32 random bytes, base64). Keep them: two-step verification secrets are encrypted with them.
# Llaves de la aplicación. No las cambies: la verificación en dos pasos depende de ellas.
APP_ENCRYPTION_KEY=${keys.APP_ENCRYPTION_KEY}
APP_HMAC_KEY=${keys.APP_HMAC_KEY}

# Messages are printed in the terminal instead of being sent (no Twilio / SMTP accounts needed).
SMS_PROVIDER=console
EMAIL_PROVIDER=console
PUSH_PROVIDER=console

# Files (photos, signatures, PDFs) on this computer.
STORAGE_DRIVER=local
STORAGE_LOCAL_DIR=./.local/uploads

# Stripe test keys, if you want to try card payments (optional).
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_PUBLISHABLE_KEY=
`;

/**
 * Makes sure apps/api/.env exists and holds two valid, different keys.
 * Returns the parsed file and what was done, so the launcher can tell the user.
 */
export function ensureApiEnv(file) {
  if (!existsSync(file)) {
    const keys = { APP_ENCRYPTION_KEY: newKey(), APP_HMAC_KEY: newKey() };
    writePrivate(file, API_ENV_TEMPLATE(keys));
    return { env: parseDotenv(readFileSync(file, 'utf8')), created: true, filled: [] };
  }
  const text = readFileSync(file, 'utf8');
  const env = parseDotenv(text);
  const fixes = {};
  if (!isKey32(env.APP_ENCRYPTION_KEY)) fixes.APP_ENCRYPTION_KEY = newKey();
  if (
    !isKey32(env.APP_HMAC_KEY) ||
    env.APP_HMAC_KEY === (fixes.APP_ENCRYPTION_KEY ?? env.APP_ENCRYPTION_KEY)
  )
    fixes.APP_HMAC_KEY = newKey();
  const filled = Object.keys(fixes);
  if (filled.length) {
    writeFileSync(file, setEnvValues(text, fixes));
    Object.assign(env, fixes);
  }
  return { env, created: false, filled };
}

export const SUPABASE_PROJECT_REF = 'nuxgncnfmuabxlgfsvvy';
export const SUPABASE_URL = `https://${SUPABASE_PROJECT_REF}.supabase.co`;
export const SUPABASE_POOLER_HOST = 'aws-2-us-east-1.pooler.supabase.com';

/** The session-pooler connection string from docs/OPERATIONS.md, with the password URL-encoded. */
export function supabaseDatabaseUrl(password) {
  return `postgresql://postgres.${SUPABASE_PROJECT_REF}:${encodeURIComponent(password)}@${SUPABASE_POOLER_HOST}:5432/postgres?sslmode=require`;
}

/** Writes apps/api/.env.supabase (mode 600). Values are written as given; nothing is printed. */
export function writeSupabaseEnv(file, values) {
  const lines = [
    '# apps/api/.env.supabase — created by `npm run local -- --supabase`. PRIVATE: production credentials. Never commit; delete to enter them again.',
    '# Credenciales de PRODUCCIÓN (Supabase). Privado: nunca lo subas a git; bórralo para volver a escribirlas.',
    `DATABASE_URL=${values.DATABASE_URL}`,
    `SUPABASE_URL=${values.SUPABASE_URL}`,
    `SUPABASE_SERVICE_ROLE_KEY=${values.SUPABASE_SERVICE_ROLE_KEY}`,
    'STORAGE_DRIVER=supabase',
    'SUPABASE_FILES_BUCKET=ias-files',
    'SUPABASE_BACKUPS_BUCKET=ias-backups',
  ];
  if (values.APP_ENCRYPTION_KEY && values.APP_HMAC_KEY) {
    lines.push(
      "# The server's application keys (Render): two-step verification set up on the server works here too.",
    );
    lines.push(
      `APP_ENCRYPTION_KEY=${values.APP_ENCRYPTION_KEY}`,
      `APP_HMAC_KEY=${values.APP_HMAC_KEY}`,
    );
  }
  writePrivate(file, `${lines.join('\n')}\n`);
}

/** What .env.supabase must contain to be usable. */
export function supabaseEnvProblems(env) {
  const problems = [];
  if (!env.DATABASE_URL) problems.push('DATABASE_URL');
  else {
    try {
      const url = new URL(env.DATABASE_URL);
      if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname)
        problems.push('DATABASE_URL');
    } catch {
      problems.push('DATABASE_URL');
    }
  }
  if (!env.SUPABASE_URL) problems.push('SUPABASE_URL');
  if (!env.SUPABASE_SERVICE_ROLE_KEY) problems.push('SUPABASE_SERVICE_ROLE_KEY');
  return problems;
}

/**
 * The environment for the API (and the local worker). The file provides the
 * keys and optional extras (Stripe test keys...); the launcher decides ports,
 * URLs, providers and storage so the apps work whatever the file says.
 */
export function composeApiEnv({ mode, base, supabase = {}, ports, databaseUrl, localDir }) {
  const team = `http://localhost:${ports.team}`;
  // Customer app on 127.0.0.1, staff app on localhost: one session cookie per host, so both apps
  // can be signed in at the same time in the same browser (see printBox in main.mjs).
  const client = `http://127.0.0.1:${ports.client}`;
  const origins = [
    team,
    client,
    `http://127.0.0.1:${ports.team}`,
    `http://localhost:${ports.client}`,
  ];
  const env = { ...base };
  // Backups belong to the server: never from a laptop, in either mode.
  for (const key of [
    'BACKUP_S3_BUCKET',
    'BACKUP_ENCRYPTION_KEY',
    'BACKUP_HEARTBEAT_URL',
    'BACKUP_S3_ACCESS_KEY_ID',
    'BACKUP_S3_SECRET_ACCESS_KEY',
  ])
    delete env[key];
  Object.assign(env, {
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: String(ports.api),
    LOG_LEVEL: base.LOG_LEVEL && base.LOG_LEVEL !== 'silent' ? base.LOG_LEVEL : 'info',
    TRUST_PROXY: '0',
    DATABASE_URL: databaseUrl,
    CORS_ORIGINS: origins.join(','),
    PUBLIC_CLIENT_APP_URL: client,
    PUBLIC_TEAM_APP_URL: team,
    // No PUBLIC_API_URL here: the apps reach the API through their own origin (the Vite proxy), so the
    // API's file links stay relative. An absolute http://127.0.0.1:<api> link would be another origin
    // for the browser and the apps' content security policy would block every photo thumbnail.
    COOKIE_SECURE: 'false',
    // Demo: the sample accounts sign in with the password alone. Real data: two-step stays mandatory.
    MFA_ENFORCED: mode === 'demo' ? 'false' : 'true',
    // Demo: customers sign in with the phone number alone (the app verifies the code itself).
    DEMO_SIGN_IN_WITHOUT_CODE: mode === 'demo' ? 'true' : 'false',
    // Demo: generous sign-in limits, so trying the apps over and over never says "wait 15 minutes".
    ...(mode === 'demo' && !base.AUTH_RATE_LIMITS
      ? {
          AUTH_RATE_LIMITS:
            'staffLogin=1000/60,staffMfa=1000/60,staffForgotPassword=1000/60,staffActionToken=1000/60,portalRequestCode=1000/60,portalRegister=1000/60,portalVerifyCode=1000/60,accountActions=1000/60',
        }
      : {}),
    SMS_PROVIDER: 'console',
    EMAIL_PROVIDER: 'console',
    PUSH_PROVIDER: 'console',
  });
  if (mode === 'supabase') {
    Object.assign(env, {
      STORAGE_DRIVER: 'supabase',
      SUPABASE_URL: supabase.SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: supabase.SUPABASE_SERVICE_ROLE_KEY,
      SUPABASE_FILES_BUCKET: supabase.SUPABASE_FILES_BUCKET || 'ias-files',
      SUPABASE_BACKUPS_BUCKET: supabase.SUPABASE_BACKUPS_BUCKET || 'ias-backups',
    });
    if (supabase.DATABASE_SSL_CA) env.DATABASE_SSL_CA = supabase.DATABASE_SSL_CA;
    if (isKey32(supabase.APP_ENCRYPTION_KEY) && isKey32(supabase.APP_HMAC_KEY)) {
      env.APP_ENCRYPTION_KEY = supabase.APP_ENCRYPTION_KEY;
      env.APP_HMAC_KEY = supabase.APP_HMAC_KEY;
    }
    for (const key of [
      'STRIPE_SECRET_KEY',
      'STRIPE_WEBHOOK_SECRET',
      'STRIPE_PUBLISHABLE_KEY',
      'STRIPE_PRICE_DEEP_FREEZE',
    ]) {
      if (supabase[key]) env[key] = supabase[key];
    }
  } else {
    Object.assign(env, {
      STORAGE_DRIVER: 'local',
      STORAGE_LOCAL_DIR: path.join(localDir, 'uploads'),
    });
    for (const key of [
      'SUPABASE_URL',
      'SUPABASE_SERVICE_ROLE_KEY',
      'DATABASE_SSL_CA',
      'S3_ENDPOINT',
      'S3_BUCKET',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
    ])
      delete env[key];
  }
  // Empty values would be treated as unset by the API anyway; drop them so the child environment stays clean.
  for (const [key, value] of Object.entries(env))
    if (value === undefined || value === '') delete env[key];
  return env;
}
