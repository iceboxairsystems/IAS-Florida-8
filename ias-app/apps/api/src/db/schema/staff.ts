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
    /** Hashed one-time recovery codes (JSON array of sha256 hex). */
    recoveryCodeHashes: text().array(),
    /** Calendar color for the schedule, e.g. "#0EA5E9". */
    color: text().notNull().default('#0EA5E9'),
    active: boolean().notNull().default(true),
    failedLoginCount: integer().notNull().default(0),
    lockedUntil: ts(),
    lastLoginAt: ts(),
    passwordChangedAt: ts(),
    ...timestamps(),
  },
  (t) => [uniqueIndex('staff_users_email_key').on(t.email)],
);
