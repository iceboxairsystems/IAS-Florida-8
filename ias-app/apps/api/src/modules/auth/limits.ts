/**
 * Brute-force and abuse limits for the sign-in endpoints.
 *
 * Per-IP limits use @fastify/rate-limit (in memory, per API instance).
 * Per-account limits (lockout, codes per destination) live in the database so
 * they hold across instances and restarts.
 *
 * Per-IP limits can be tuned without a code change through the environment:
 *   AUTH_RATE_LIMITS="staffLogin=10/900,portalVerifyCode=10/900"   (name=max/windowSeconds)
 *   AUTH_RESPONSE_FLOOR_MS=300   minimum response time of endpoints that must not reveal
 *                                whether an account exists
 */
export interface RateRule {
  max: number;
  windowMs: number;
}

const MINUTE = 60_000;

export const DEFAULT_AUTH_RATE_LIMITS = {
  /** POST /auth/staff/login */
  staffLogin: { max: 10, windowMs: 15 * MINUTE },
  /** POST /auth/staff/mfa/* (setup, enable, verify, recovery codes) */
  staffMfa: { max: 10, windowMs: 15 * MINUTE },
  /** POST /auth/staff/forgot-password */
  staffForgotPassword: { max: 5, windowMs: 15 * MINUTE },
  /** POST /auth/staff/accept-invite, /auth/staff/reset-password */
  staffActionToken: { max: 10, windowMs: 15 * MINUTE },
  /** POST /auth/portal/request-code */
  portalRequestCode: { max: 10, windowMs: 15 * MINUTE },
  /** POST /auth/portal/register */
  portalRegister: { max: 5, windowMs: 60 * MINUTE },
  /** POST /auth/portal/verify-code */
  portalVerifyCode: { max: 10, windowMs: 15 * MINUTE },
  /** DELETE /auth/portal/account, POST /auth/logout-all */
  accountActions: { max: 10, windowMs: 15 * MINUTE },
} satisfies Record<string, RateRule>;

export type AuthRateLimitName = keyof typeof DEFAULT_AUTH_RATE_LIMITS;
export type AuthRateLimits = Record<AuthRateLimitName, RateRule>;

/** Staff accounts lock after this many failed password or code attempts... */
export const LOCKOUT_THRESHOLD = 5;
/** ...for this long. */
export const LOCKOUT_MS = 15 * MINUTE;

/** Customer sign-in codes. */
export const OTP_TTL_MS = 10 * MINUTE;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_PER_DESTINATION_PER_HOUR = 5;

/** Password-reset emails per account per hour (more requests are silently ignored). */
export const RESET_EMAILS_PER_HOUR = 3;

export const DEFAULT_RESPONSE_FLOOR_MS = 300;

export interface AuthLimits {
  rate: AuthRateLimits;
  /** Minimum response time for enumeration-sensitive endpoints. */
  responseFloorMs: number;
}

/** Reads overrides from the environment. Throws on malformed values so a typo fails at startup. */
export function loadAuthLimits(env: NodeJS.ProcessEnv = process.env): AuthLimits {
  const rate: AuthRateLimits = { ...DEFAULT_AUTH_RATE_LIMITS };
  const raw = env.AUTH_RATE_LIMITS?.trim();
  if (raw) {
    for (const entry of raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)) {
      const match = /^([A-Za-z]+)=(\d+)\/(\d+)$/.exec(entry);
      if (!match || !Object.hasOwn(DEFAULT_AUTH_RATE_LIMITS, match[1]!)) {
        throw new Error(
          `AUTH_RATE_LIMITS: invalid entry "${entry}" (expected name=max/windowSeconds)`,
        );
      }
      const max = Number(match[2]);
      const windowSeconds = Number(match[3]);
      if (max < 1 || windowSeconds < 1)
        throw new Error(`AUTH_RATE_LIMITS: "${entry}" must be positive`);
      rate[match[1] as AuthRateLimitName] = { max, windowMs: windowSeconds * 1000 };
    }
  }
  let responseFloorMs = DEFAULT_RESPONSE_FLOOR_MS;
  if (env.AUTH_RESPONSE_FLOOR_MS !== undefined && env.AUTH_RESPONSE_FLOOR_MS !== '') {
    responseFloorMs = Number(env.AUTH_RESPONSE_FLOOR_MS);
    if (!Number.isInteger(responseFloorMs) || responseFloorMs < 0 || responseFloorMs > 5000) {
      throw new Error('AUTH_RESPONSE_FLOOR_MS must be an integer between 0 and 5000');
    }
  }
  return { rate, responseFloorMs };
}

/**
 * In-memory stand-in for the database lockout, used for emails that have no
 * staff account, so that "locked" responses look the same whether or not the
 * account exists. Bounded in size; oldest entries are dropped first.
 */
export class UnknownAccountThrottle {
  private readonly entries = new Map<string, { count: number; lockedUntil: number }>();

  constructor(private readonly maxEntries = 10_000) {}

  /**
   * Mirrors the database reservation: `allowed` is false while "locked";
   * `locksOnFailure` marks the attempt that starts the "lock", so the answer
   * (locked, with the time left) matches a real account's attempt by attempt.
   */
  reserve(key: string, now = Date.now()): { allowed: boolean; locksOnFailure: boolean; lockedUntil: Date | null } {
    let entry = this.entries.get(key);
    if (entry && entry.lockedUntil > now)
      return { allowed: false, locksOnFailure: false, lockedUntil: new Date(entry.lockedUntil) };
    if (!entry || (entry.lockedUntil !== 0 && entry.lockedUntil <= now))
      entry = { count: 0, lockedUntil: 0 };
    entry.count += 1;
    let locksOnFailure = false;
    if (entry.count >= LOCKOUT_THRESHOLD) {
      entry.lockedUntil = now + LOCKOUT_MS;
      entry.count = 0;
      locksOnFailure = true;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    if (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    return { allowed: true, locksOnFailure, lockedUntil: locksOnFailure ? new Date(entry.lockedUntil) : null };
  }
}

/** Waits until at least `floorMs` have passed since `startedAt`. */
export async function responseFloor(startedAt: number, floorMs: number): Promise<void> {
  const remaining = floorMs - (Date.now() - startedAt);
  if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
}
