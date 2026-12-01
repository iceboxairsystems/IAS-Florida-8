/**
 * Password hashing (argon2id) and the password policy.
 *
 * Parameters follow the OWASP Password Storage Cheat Sheet minimum for
 * argon2id (19 MiB memory, 2 iterations, 1 lane). Hashes made with older
 * parameters are upgraded on the next successful sign-in (`needsRehash`).
 */
import { hash, parseOptions, verify, type Algorithm, type Options } from '@node-rs/argon2';
import { PASSWORD_PROBLEM_MESSAGES, passwordProblems } from '@ias/shared';
import { randomToken } from './crypto';
import { badRequest } from './errors';

/** Algorithm.Argon2id; the enum is a `const enum`, which isolatedModules can't read. */
const ARGON2ID = 2 as Algorithm;

export const ARGON2_OPTIONS: Options = {
  algorithm: ARGON2ID,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
};

/**
 * Unicode NFKC normalization (NIST SP 800-63B 5.1.1.2): "é" typed as one
 * character or as "e" + accent, on any device, is the same password.
 */
function normalize(password: string): string {
  return password.normalize('NFKC');
}

export function hashPassword(password: string): Promise<string> {
  return hash(normalize(password), ARGON2_OPTIONS);
}

let dummyHash: Promise<string> | null = null;
/** A real hash of a random value, so checks for unknown accounts take as long as real ones. */
function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(randomToken(24));
  return dummyHash;
}

/**
 * Verifies a password against a stored hash. With `storedHash` null (unknown
 * account, invite not accepted yet) it still runs a full argon2 verification
 * against a dummy hash and returns false, so response time doesn't reveal
 * whether the account exists.
 */
export async function verifyPassword(
  storedHash: string | null | undefined,
  password: string,
): Promise<boolean> {
  if (!storedHash) {
    await verify(await getDummyHash(), normalize(password)).catch(() => false);
    return false;
  }
  try {
    return await verify(storedHash, normalize(password));
  } catch {
    // Malformed hash in the database: treat as a failed check, never as a crash or a pass.
    return false;
  }
}

/** True when the stored hash uses weaker parameters than the current policy. */
export function needsRehash(storedHash: string): boolean {
  try {
    const parsed = parseOptions(storedHash);
    return (
      parsed.algorithm !== ARGON2ID ||
      parsed.memoryCost < ARGON2_OPTIONS.memoryCost! ||
      parsed.timeCost < ARGON2_OPTIONS.timeCost! ||
      parsed.outputLen < ARGON2_OPTIONS.outputLen!
    );
  } catch {
    return true;
  }
}

/**
 * Throws a 400 with friendly field errors when the password breaks the policy
 * (length 12-128, not the person's name or email, not a common password).
 */
export function assertPasswordPolicy(
  password: string,
  context: { email?: string | null; name?: string | null },
  field = 'password',
): void {
  const problems = passwordProblems(password, context);
  if (problems.length) {
    throw badRequest(PASSWORD_PROBLEM_MESSAGES[problems[0]!].en, {
      [field]: problems.map((p) => PASSWORD_PROBLEM_MESSAGES[p].en),
    });
  }
}
