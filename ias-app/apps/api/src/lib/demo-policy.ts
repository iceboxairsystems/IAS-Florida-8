/**
 * Rules of the private hosted demo (IAS_PREVIEW=true; docs/OPERATIONS.md section 3b,
 * docs/SECURITY.md section 13). Everything that protects the demo comes from the
 * environment, never from the repository:
 *
 *   DEMO_GATE_SECRET     the access code of the gate in front of every page, asset and
 *                        API route (plugins/demo-gate.ts); 12+ characters
 *   SEED_DEMO_PASSWORD   the password of the four fictitious staff accounts the seed
 *                        creates (db/seed.ts, run by db/migrate.ts); it must pass the
 *                        same policy as any staff password, checked against the demo
 *                        people's names and emails
 *   DEMO_KEY_SEED        random string Render generates; infra/demo-entrypoint.sh derives
 *                        APP_ENCRYPTION_KEY and APP_HMAC_KEY from it (16+ characters)
 *
 * `loadConfig` (API and worker) refuses to start without the gate code and `migrate.js`
 * refuses to seed without a good demo password, so the demo can never come up open or with
 * the password printed in the docs.
 * No value is ever included in a message.
 */
import { PASSWORD_PROBLEM_MESSAGES, passwordProblems, type PasswordProblem } from '@ias/shared';

export const DEMO_GATE_SECRET_MIN_LENGTH = 12;
export const DEMO_KEY_SEED_MIN_LENGTH = 16;

/**
 * The fictitious staff of the demo seed (apps/api/src/db/seed.ts, DEMO_STAFF). The demo
 * password may not contain their names or emails (the staff password policy). Kept in
 * step with the seed by apps/api/test/demo-gate.test.ts.
 */
export const DEMO_STAFF_IDENTITIES: readonly { role: string; name: string; email: string }[] = [
  { role: 'owner', name: 'Luis Herrera', email: 'owner@demo.iasflorida.com' },
  { role: 'dispatcher', name: 'Ana Morales', email: 'dispatch@demo.iasflorida.com' },
  { role: 'technician', name: 'Carlos Ruiz', email: 'carlos@demo.iasflorida.com' },
  { role: 'technician', name: 'Mike Johnson', email: 'mike@demo.iasflorida.com' },
];

const WHERE_TO_SET = 'set it in the Render dashboard when the Blueprint asks for it (or in the environment), never in git';

/** Why DEMO_GATE_SECRET is not acceptable, or null when it is. */
export function demoGateSecretProblem(value: string | undefined): string | null {
  if (value === undefined || value.trim() === '') {
    return `DEMO_GATE_SECRET is missing: the access code of the private demo (${DEMO_GATE_SECRET_MIN_LENGTH}+ characters); ${WHERE_TO_SET}`;
  }
  if ([...value].length < DEMO_GATE_SECRET_MIN_LENGTH) {
    return `DEMO_GATE_SECRET is too short: use at least ${DEMO_GATE_SECRET_MIN_LENGTH} characters`;
  }
  return null;
}

/** Every rule the demo password breaks for any of the demo people (empty = acceptable). */
export function demoPasswordProblems(value: string): PasswordProblem[] {
  const problems = new Set<PasswordProblem>();
  for (const who of DEMO_STAFF_IDENTITIES) for (const problem of passwordProblems(value, who)) problems.add(problem);
  return [...problems];
}

/** Why SEED_DEMO_PASSWORD is not acceptable, or null when it is. */
export function demoPasswordProblem(value: string | undefined): string | null {
  if (value === undefined || value.trim() === '') {
    return `SEED_DEMO_PASSWORD is missing: the password of the demo accounts (12-128 characters, staff password policy); ${WHERE_TO_SET}`;
  }
  const problems = demoPasswordProblems(value);
  if (!problems.length) return null;
  const details = problems.map((problem) => PASSWORD_PROBLEM_MESSAGES[problem].en).join(' ');
  return (
    `SEED_DEMO_PASSWORD does not meet the staff password policy: ${details} ` +
    'Choose 12 to 128 characters that are not a common password or sequence and do not contain the demo ' +
    "people's names or emails (owner, dispatch, demo, Luis Herrera, Ana Morales, Carlos Ruiz, Mike Johnson)."
  );
}

/** Why DEMO_KEY_SEED cannot derive the keys, or null when it can (mirrors infra/demo-derive-key.cjs). */
export function demoKeySeedProblem(value: string | undefined): string | null {
  if (value === undefined || value.trim() === '') return 'DEMO_KEY_SEED is missing (Render generates it: generateValue in render.yaml)';
  if ([...value].length < DEMO_KEY_SEED_MIN_LENGTH) return `DEMO_KEY_SEED is too short: use at least ${DEMO_KEY_SEED_MIN_LENGTH} characters`;
  return null;
}

/**
 * Every reason a hosted-demo process (API, worker) may not start (empty = fine): the gate code.
 * The demo password is checked where the accounts are created (migrate.js on the service that
 * seeds, see demoPasswordProblem), so the customer service does not need it.
 */
export function demoStartupProblems(env: { DEMO_GATE_SECRET?: string | undefined }): string[] {
  return [demoGateSecretProblem(env.DEMO_GATE_SECRET)].filter((problem): problem is string => problem !== null);
}
