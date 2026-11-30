/**
 * Environment configuration, validated at startup. The process refuses to
 * start in production when a required secret is missing or weak.
 */
import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

/** 32 random bytes, base64. Generate with: openssl rand -base64 32 */
const key32 = z
  .string()
  .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes encoded as base64 (openssl rand -base64 32)');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Number of proxies in front of the API (load balancer = 1). Needed for real client IPs. */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),

  DATABASE_URL: z.string().url(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).default(10),

  /** AES-256-GCM key for secrets stored in the database (TOTP secrets). */
  APP_ENCRYPTION_KEY: key32,
  /** HMAC key for one-time codes and other keyed hashes. */
  APP_HMAC_KEY: key32,

  /** Allowed browser origins, comma-separated. Capacitor apps use capacitor://localhost and https://localhost. */
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173,http://localhost:5174')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  PUBLIC_CLIENT_APP_URL: z.string().url().default('http://localhost:5173'),
  PUBLIC_TEAM_APP_URL: z.string().url().default('http://localhost:5174'),
  /** Secure cookies (HTTPS only). Always true in production. */
  COOKIE_SECURE: bool.optional(),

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

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('./.local/uploads'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),

  /** Backups: separate bucket/prefix and a separate encryption key. */
  BACKUP_S3_BUCKET: z.string().optional(),
  BACKUP_ENCRYPTION_KEY: key32.optional(),
  BACKUP_RETENTION_DAYS: z.coerce.number().int().min(1).default(35),

  /** Seed the first owner account on an empty database. */
  BOOTSTRAP_OWNER_EMAIL: z.string().email().optional(),
  BOOTSTRAP_OWNER_NAME: z.string().optional(),
});

export type AppConfig = z.infer<typeof schema> & { COOKIE_SECURE: boolean };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const config = parsed.data;
  const production = config.NODE_ENV === 'production';
  if (production) {
    const missing: string[] = [];
    if (!config.STRIPE_SECRET_KEY) missing.push('STRIPE_SECRET_KEY');
    if (!config.STRIPE_WEBHOOK_SECRET) missing.push('STRIPE_WEBHOOK_SECRET');
    if (config.SMS_PROVIDER === 'console') missing.push('SMS_PROVIDER=twilio');
    if (config.EMAIL_PROVIDER === 'console') missing.push('EMAIL_PROVIDER=smtp');
    if (config.STORAGE_DRIVER === 'local') missing.push('STORAGE_DRIVER=s3');
    if (config.APP_ENCRYPTION_KEY === config.APP_HMAC_KEY) missing.push('APP_HMAC_KEY (must differ from APP_ENCRYPTION_KEY)');
    if (missing.length) throw new Error(`Production configuration incomplete: ${missing.join(', ')}`);
  }
  return { ...config, COOKIE_SECURE: config.COOKIE_SECURE ?? production };
}
