import { boolean, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { id, ts } from './columns';
import { actionTokenPurposeEnum, clientPlatformEnum, otpPurposeEnum, pushPlatformEnum, sessionSubjectEnum } from './enums';
import { staffUsers } from './staff';

/**
 * Sign-in sessions for staff and portal users. The client holds a random
 * 256-bit token; only its sha256 is stored, so a database leak doesn't leak
 * usable sessions.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    tokenHash: text().notNull(),
    subjectType: sessionSubjectEnum().notNull(),
    subjectId: uuid().notNull(),
    /** Staff only: password checked but two-step verification still pending. */
    mfaPending: boolean().notNull().default(false),
    createdAt: ts().notNull().defaultNow(),
    lastSeenAt: ts().notNull().defaultNow(),
    /** Sliding idle timeout is enforced from lastSeenAt; this is the hard cap. */
    expiresAt: ts().notNull(),
    revokedAt: ts(),
    ip: text(),
    userAgent: text(),
    /** Where the session was opened from: web, ios or android (null for sessions issued before this was recorded). */
    platform: clientPlatformEnum(),
  },
  (t) => [uniqueIndex('sessions_token_hash_key').on(t.tokenHash), index('sessions_subject_idx').on(t.subjectType, t.subjectId)],
);

/** One-time codes sent by SMS or email. Only a keyed hash of the code is stored. */
export const otpCodes = pgTable(
  'otp_codes',
  {
    id: id(),
    purpose: otpPurposeEnum().notNull(),
    /** E.164 phone or lower-case email. */
    destination: text().notNull(),
    codeHash: text().notNull(),
    attempts: integer().notNull().default(0),
    expiresAt: ts().notNull(),
    consumedAt: ts(),
    ip: text(),
    createdAt: ts().notNull().defaultNow(),
  },
  (t) => [index('otp_codes_destination_idx').on(t.destination, t.createdAt)],
);

/** Single-use links: staff invites and password resets. Only the token hash is stored. */
export const actionTokens = pgTable(
  'action_tokens',
  {
    id: id(),
    tokenHash: text().notNull(),
    purpose: actionTokenPurposeEnum().notNull(),
    staffUserId: uuid()
      .notNull()
      .references(() => staffUsers.id, { onDelete: 'cascade' }),
    expiresAt: ts().notNull(),
    consumedAt: ts(),
    createdAt: ts().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('action_tokens_hash_key').on(t.tokenHash),
    index('action_tokens_staff_idx').on(t.staffUserId, t.purpose, t.createdAt),
  ],
);

/** Phones registered for push notifications (APNs / FCM). */
export const pushDevices = pgTable(
  'push_devices',
  {
    id: id(),
    subjectType: sessionSubjectEnum().notNull(),
    subjectId: uuid().notNull(),
    platform: pushPlatformEnum().notNull(),
    token: text().notNull(),
    createdAt: ts().notNull().defaultNow(),
    lastSeenAt: ts().notNull().defaultNow(),
  },
  (t) => [uniqueIndex('push_devices_token_key').on(t.token), index('push_devices_subject_idx').on(t.subjectType, t.subjectId)],
);
