import { sql } from 'drizzle-orm';
import { boolean, integer, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { id, timestamps, ts } from './columns';
import { languageEnum, staffRoleEnum } from './enums';

/** Owner, dispatcher and technicians. */
export const staffUsers = pgTable(
  'staff_users',
  {
    id: id(),
    /** Stored lower-case (normalizeEmail). */
    email: text().notNull(),
    name: text().notNull(),
    phone: text(),
    role: staffRoleEnum().notNull(),
    language: languageEnum().notNull().default('en'),
    /** argon2id hash. Null until the person sets a password from the invite link. */
    passwordHash: text(),
    /** TOTP secret, AES-256-GCM encrypted with APP_ENCRYPTION_KEY. */
    totpSecretEnc: text(),
    totpEnabled: boolean().notNull().default(false),
    /** Secret being set up (not active until confirmed with a code), encrypted like totpSecretEnc. */
    totpPendingSecretEnc: text(),
    /** Last TOTP time step accepted: a code can't be used twice (replay protection). */
    totpLastUsedStep: integer(),
    totpEnabledAt: ts(),
    /** Unused one-time recovery codes, each stored as HMAC-SHA256 hex (APP_HMAC_KEY). */
    recoveryCodeHashes: text().array(),
    /** Calendar color for the schedule, e.g. "#0EA5E9". */
    color: text().notNull().default('#0EA5E9'),
    active: boolean().notNull().default(true),
    failedLoginCount: integer().notNull().default(0),
    lockedUntil: ts(),
    lastLoginAt: ts(),
    passwordChangedAt: ts(),
    /** When the latest invite email was sent (invite pending while passwordHash is null). */
    invitedAt: ts(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('staff_users_email_key').on(t.email),
    // The API stores e-mails lower-cased; this keeps two spellings of one address out even if a writer forgets.
    uniqueIndex('staff_users_email_lower_key').on(sql`lower(${t.email})`),
  ],
);
