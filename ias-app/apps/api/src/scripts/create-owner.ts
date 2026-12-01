/**
 * Creates the first owner account and prints a one-time invite link (72 h) to
 * choose a password. Two-step verification is set up at the first sign-in.
 *
 *   npm run create-owner -w @ias/api -- --email owner@iasflorida.com --name "Owner Name" [--language es] [--phone 3055551234]
 *
 * Defaults come from BOOTSTRAP_OWNER_EMAIL / BOOTSTRAP_OWNER_NAME. Refuses to
 * run when an active owner already exists (owners invite people from the app).
 *
 * Break-glass recovery for an owner who lost both the authenticator phone and
 * the recovery codes (needs server access, so it is the last resort):
 *
 *   npm run create-owner -w @ias/api -- --recover owner@iasflorida.com
 *
 * turns off two-step verification, signs the owner out everywhere, unlocks the
 * account and prints a password-reset link (1 h).
 *
 * The printed link is a credential: send it to the owner privately.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { emailSchema, languageSchema, usPhoneSchema, type Language } from '@ias/shared';
import { loadConfig, type AppConfig } from '../config';
import { createDb, type Database } from '../db/client';
import { staffUsers } from '../db/schema';
import { actionLink, auditAuth, createActionToken } from '../modules/auth/common';
import { resetStaffMfa } from '../modules/auth/staff.service';

const ownerInputSchema = z.object({
  email: emailSchema,
  name: z.string().trim().min(2, 'Enter a name').max(120),
  language: languageSchema.default('en'),
  phone: usPhoneSchema.optional(),
});

export type CreateOwnerInput = z.input<typeof ownerInputSchema>;

export class CliError extends Error {}

/** Creates the first owner and returns the invite link. */
export async function createFirstOwner(
  db: Database,
  config: AppConfig,
  input: CreateOwnerInput,
): Promise<{ staffId: string; link: string; expiresAt: Date }> {
  const parsed = ownerInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new CliError(
      parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '),
    );
  }
  const { email, name, language, phone } = parsed.data;
  return db.transaction(async (tx) => {
    const owners = await tx
      .select({ id: staffUsers.id })
      .from(staffUsers)
      .where(and(eq(staffUsers.role, 'owner'), eq(staffUsers.active, true)))
      .for('update');
    if (owners.length) {
      throw new CliError(
        'An owner already exists. Invite people from the team app, or use --recover <email> for a locked-out owner.',
      );
    }
    const [taken] = await tx
      .select({ id: staffUsers.id })
      .from(staffUsers)
      .where(eq(staffUsers.email, email))
      .limit(1);
    if (taken) throw new CliError(`A team member with the email ${email} already exists.`);
    const [row] = await tx
      .insert(staffUsers)
      .values({
        email,
        name,
        language: language as Language,
        phone: phone ?? null,
        role: 'owner',
        invitedAt: new Date(),
      })
      .returning({ id: staffUsers.id });
    const { token, expiresAt } = await createActionToken(tx, row!.id, 'staff_invite');
    await auditAuth(tx, null, {
      action: 'staff.created',
      entityType: 'staff_user',
      entityId: row!.id,
      metadata: { role: 'owner', via: 'cli' },
    });
    return { staffId: row!.id, link: actionLink(config, 'staff_invite', token), expiresAt };
  });
}

/** Break-glass: resets an owner's two-step verification and returns a password-reset (or invite) link. */
export async function recoverOwner(
  db: Database,
  config: AppConfig,
  rawEmail: string,
): Promise<{ staffId: string; link: string; expiresAt: Date }> {
  const parsedEmail = emailSchema.safeParse(rawEmail);
  if (!parsedEmail.success) throw new CliError('Enter a valid email after --recover');
  const email = parsedEmail.data;
  return db.transaction(async (tx) => {
    const [owner] = await tx
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.email, email))
      .for('update')
      .limit(1);
    if (!owner || owner.role !== 'owner')
      throw new CliError(`No owner account with the email ${email}.`);
    if (!owner.active)
      throw new CliError(
        'That owner account is deactivated. Another owner must reactivate it from the team app.',
      );
    await resetStaffMfa(tx, owner.id);
    await tx
      .update(staffUsers)
      .set({ failedLoginCount: 0, lockedUntil: null })
      .where(eq(staffUsers.id, owner.id));
    const purpose = owner.passwordHash ? 'staff_password_reset' : 'staff_invite';
    const { token, expiresAt } = await createActionToken(tx, owner.id, purpose);
    await auditAuth(tx, null, {
      action: 'staff.owner_recovered',
      entityType: 'staff_user',
      entityId: owner.id,
      metadata: { via: 'cli', mfaWasEnabled: owner.totpEnabled },
    });
    return { staffId: owner.id, link: actionLink(config, purpose, token), expiresAt };
  });
}

const USAGE =
  'Usage: create-owner --email <email> --name "<name>" [--language en|es] [--phone <phone>]\n       create-owner --recover <email>';

function readArgs(argv: string[]) {
  return parseArgs({
    args: argv,
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      language: { type: 'string' },
      phone: { type: 'string' },
      recover: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
  }).values;
}

async function main(argv: string[]): Promise<number> {
  let values: ReturnType<typeof readArgs>;
  try {
    values = readArgs(argv);
  } catch (error) {
    console.error(`Error: ${(error as Error).message}\n${USAGE}`);
    return 1;
  }
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const config = loadConfig();
  const handle = createDb(config.DATABASE_URL, { max: 1 });
  try {
    if (values.recover) {
      const result = await recoverOwner(handle.db, config, values.recover);
      console.log('Two-step verification was turned off and every session was signed out.');
      console.log(
        `Send this link privately to the owner (valid until ${result.expiresAt.toISOString()}, single use):\n\n  ${result.link}\n`,
      );
      console.log(
        'They choose a new password and set up two-step verification again at the next sign-in.',
      );
      return 0;
    }
    const result = await createFirstOwner(handle.db, config, {
      email: values.email ?? config.BOOTSTRAP_OWNER_EMAIL ?? '',
      name: values.name ?? config.BOOTSTRAP_OWNER_NAME ?? '',
      language: (values.language ?? 'en') as Language,
      ...(values.phone ? { phone: values.phone } : {}),
    });
    console.log('Owner account created.');
    console.log(
      `Send this invite link privately to the owner (valid until ${result.expiresAt.toISOString()}, single use):\n\n  ${result.link}\n`,
    );
    console.log(
      'They choose a password, then set up two-step verification with an authenticator app.',
    );
    return 0;
  } catch (error) {
    if (error instanceof CliError) {
      console.error(`Error: ${error.message}`);
      return 1;
    }
    throw error;
  } finally {
    await handle.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = await main(process.argv.slice(2));
}
