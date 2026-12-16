/**
 * Customer sign-in without passwords: a 6-digit code by text or email.
 *
 * - Codes are stored as HMAC(APP_HMAC_KEY, destination + code), expire in 10
 *   minutes, allow 5 attempts, and only the newest code for a destination works.
 * - At most 5 codes per destination per hour.
 * - Requesting a code or registering never reveals whether an account exists:
 *   the response is always the same 202, after the same minimum time.
 * - A contact becomes the person's only by receiving and confirming a code.
 *   A sign-up stores exactly one sign-in contact: the phone when given,
 *   otherwise the email. A second contact typed at sign-up is kept as plain
 *   information for the office ("not verified") and is never used to match
 *   customers, to send messages or to sign in.
 * - Rejected and disabled accounts still get a code when they ask, so the
 *   person can prove the contact is theirs and be told the account is closed
 *   (`next: 'account_closed'`, no session). Deleted accounts get nothing.
 */
import { and, count, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { Language, NotificationChannel, PortalUserStatus } from '@ias/shared';
import type { AppConfig } from '../../config';
import type { Database, DbOrTx } from '../../db/client';
import { otpCodes, portalUsers, pushDevices } from '../../db/schema';
import { hmacHex, randomDigits, safeEqual } from '../../lib/crypto';
import { badRequest, unauthorized } from '../../lib/errors';
import { notify } from '../notifications/service';
import type { PortalAuth } from '../../plugins/auth';
import { auditAuth } from './common';
import { portalNextStep, toPortalWho } from './dto';
import { OTP_MAX_ATTEMPTS, OTP_MAX_PER_DESTINATION_PER_HOUR, OTP_TTL_MS } from './limits';
import { createSession, revokeAllSessions, revokeSession, type IssuedSession } from './sessions';

type PortalUserRow = typeof portalUsers.$inferSelect;

export interface PortalAuthContext {
  db: Database;
  config: AppConfig;
  request: FastifyRequest;
}

export type Contact = { phone: string; email?: undefined } | { email: string; phone?: undefined };

type ContactInput = { phone?: string | undefined; email?: string | undefined };
type CodeChannel = Extract<NotificationChannel, 'sms' | 'email'>;

/** Statuses that may sign in (pending users get a session but portal routes wait for approval). */
const SIGN_IN_STATUSES: readonly PortalUserStatus[] = ['pending', 'active'];
/** Statuses that may receive a code: the two above, plus closed accounts that are told so after verifying. */
const CODE_STATUSES: readonly PortalUserStatus[] = ['pending', 'active', 'rejected', 'disabled'];

const invalidCode = () =>
  badRequest('That code is not valid or has expired. Request a new code and try again.', {
    code: ['That code is not valid or has expired'],
  });

function destinationOf(contact: ContactInput): { destination: string; channel: CodeChannel } {
  if (contact.phone) return { destination: contact.phone, channel: 'sms' };
  if (contact.email) return { destination: contact.email, channel: 'email' };
  throw badRequest('Enter your phone number or your email');
}

function codeHash(hmacKey: string, destination: string, code: string): string {
  return hmacHex(hmacKey, `portal-otp:${destination}:${code}`);
}

/**
 * The channel an account signs in with. Accounts created by the client app hold
 * one contact; older pending accounts may hold two, of which only the phone
 * (the code destination at sign-up) was ever verified.
 */
export function signInChannelOf(user: Pick<PortalUserRow, 'phone' | 'email'>): CodeChannel | null {
  if (user.phone) return 'sms';
  if (user.email) return 'email';
  return null;
}

/**
 * The portal user this contact can get a code for, if any. A pending account
 * answers only through its verified channel: a second contact that was typed
 * at sign-up but never confirmed does not sign anyone in.
 */
async function findCodeUser(db: DbOrTx, contact: ContactInput): Promise<PortalUserRow | null> {
  const { channel } = destinationOf(contact);
  const match = contact.phone ? eq(portalUsers.phone, contact.phone) : eq(portalUsers.email, contact.email!);
  const [user] = await db
    .select()
    .from(portalUsers)
    .where(and(match, isNull(portalUsers.deletedAt), inArray(portalUsers.status, [...CODE_STATUSES])))
    .limit(1);
  if (!user) return null;
  if (user.status === 'pending' && signInChannelOf(user) !== channel) return null;
  return user;
}

/**
 * Sends a new code unless the destination already got the hourly maximum.
 * Older unused codes for the destination stop working.
 */
async function issueCode(
  db: DbOrTx,
  ctx: PortalAuthContext,
  input: {
    user: PortalUserRow;
    destination: string;
    channel: CodeChannel;
    purpose: 'portal_login' | 'portal_signup';
  },
): Promise<string | null> {
  return db.transaction(async (tx) => {
    // One request at a time per destination, so the hourly cap holds under parallel requests.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`otp:${input.destination}`}, 0))`,
    );
    const [recent] = await tx
      .select({ n: count() })
      .from(otpCodes)
      .where(
        and(
          eq(otpCodes.destination, input.destination),
          gt(otpCodes.createdAt, new Date(Date.now() - 60 * 60 * 1000)),
        ),
      );
    // The hourly cap per phone/email does not apply in the local demo (the code is never sent anywhere).
    const capped = !ctx.config.DEMO_SIGN_IN_WITHOUT_CODE && (recent?.n ?? 0) >= OTP_MAX_PER_DESTINATION_PER_HOUR;
    if (capped) {
      await auditAuth(tx, ctx.request, {
        action: 'portal.code_throttled',
        entityType: 'portal_user',
        entityId: input.user.id,
        metadata: { channel: input.channel },
      });
      return null;
    }
    const now = new Date();
    await tx
      .update(otpCodes)
      .set({ consumedAt: now })
      .where(and(eq(otpCodes.destination, input.destination), isNull(otpCodes.consumedAt)));
    const code = randomDigits(6);
    await tx.insert(otpCodes).values({
      purpose: input.purpose,
      destination: input.destination,
      codeHash: codeHash(ctx.config.APP_HMAC_KEY, input.destination, code),
      expiresAt: new Date(now.getTime() + OTP_TTL_MS),
      ip: ctx.request.ip,
    });
    await notify(tx, {
      key: 'login_code',
      to:
        input.channel === 'sms'
          ? { phone: input.destination, language: input.user.language }
          : { email: input.destination, language: input.user.language },
      channels: [input.channel],
      vars: { code, minutes: OTP_TTL_MS / 60_000 },
    });
    await auditAuth(tx, ctx.request, {
      action: 'portal.code_sent',
      entityType: 'portal_user',
      entityId: input.user.id,
      metadata: { channel: input.channel, purpose: input.purpose },
    });
    return code;
  });
}

/** Local demo only (DEMO_SIGN_IN_WITHOUT_CODE): hand the code back so the app signs in by itself. */
function demoCodeFor(ctx: PortalAuthContext, code: string | null): PortalCodeRequestedResult {
  return ctx.config.DEMO_SIGN_IN_WITHOUT_CODE && code ? { demoCode: code } : {};
}

export interface PortalCodeRequestedResult {
  demoCode?: string;
}

/** POST /auth/portal/request-code. Sends a code only if a portal account answers to that contact. */
export async function requestPortalCode(
  ctx: PortalAuthContext,
  contact: ContactInput,
): Promise<PortalCodeRequestedResult> {
  const { destination, channel } = destinationOf(contact);
  const user = await findCodeUser(ctx.db, contact);
  if (!user) return {};
  const code = await issueCode(ctx.db, ctx, { user, destination, channel, purpose: 'portal_login' });
  return demoCodeFor(ctx, code);
}

export interface PortalRegisterInput {
  name: string;
  phone?: string | undefined;
  email?: string | undefined;
  language: Language;
  smsConsent: boolean;
  signupDetails?: string | undefined;
}

/** Label under which a second, unverified contact is kept for the office. */
export const UNVERIFIED_CONTACT_LABEL = 'Also gave (not verified)';

/** Appends the second contact to the sign-up details as plain information for the office. */
export function withUnverifiedContact(details: string | undefined, second: { email?: string; phone?: string }): string | null {
  const note = second.email
    ? `${UNVERIFIED_CONTACT_LABEL} email: ${second.email}`
    : second.phone
      ? `${UNVERIFIED_CONTACT_LABEL} phone: ${second.phone}`
      : null;
  const parts = [details?.trim() || null, note].filter((p): p is string => Boolean(p));
  return parts.length ? parts.join('\n') : null;
}

/**
 * POST /auth/portal/register. Creates a pending account whose only sign-in
 * contact is the one the code is sent to (phone first), and sends the code.
 * If that contact already has an account, nothing is changed and, like
 * request-code, a plain sign-in code goes to that account instead (never the
 * new sign-up's text). The answer is the same 202 either way.
 */
export async function registerPortalUser(
  ctx: PortalAuthContext,
  input: PortalRegisterInput,
): Promise<PortalCodeRequestedResult> {
  const { db, request } = ctx;
  const { destination, channel } = destinationOf(input);
  const signIn: Contact = channel === 'sms' ? { phone: input.phone! } : { email: input.email! };
  // Typed alongside the phone: information for the office until the customer verifies it.
  const second = channel === 'sms' && input.email ? { email: input.email } : {};

  const [existing] = await db
    .select()
    .from(portalUsers)
    .where(
      and(
        isNull(portalUsers.deletedAt),
        signIn.phone ? eq(portalUsers.phone, signIn.phone) : eq(portalUsers.email, signIn.email!),
      ),
    )
    .limit(1);

  if (existing) {
    // Someone already uses this contact: never update that account from an anonymous request.
    const code = SIGN_IN_STATUSES.includes(existing.status)
      ? await issueCode(db, ctx, { user: existing, destination, channel, purpose: 'portal_login' })
      : null;
    await auditAuth(db, request, {
      action: 'portal.register_existing_contact',
      entityType: 'portal_user',
      entityId: existing.id,
      metadata: { channel, status: existing.status },
    });
    return demoCodeFor(ctx, code);
  }

  const created = await db.transaction(async (tx) => {
    const smsConsent = input.smsConsent && Boolean(signIn.phone);
    const now = new Date();
    const [user] = await tx
      .insert(portalUsers)
      .values({
        status: 'pending',
        name: input.name,
        phone: signIn.phone ?? null,
        email: signIn.email ?? null,
        language: input.language,
        signupDetails: withUnverifiedContact(input.signupDetails, second),
        smsConsent,
        smsConsentAt: smsConsent ? now : null,
        smsConsentSource: smsConsent ? 'client_app' : null,
      })
      // A parallel sign-up with the same phone/email wins the unique index; this one quietly does nothing.
      .onConflictDoNothing()
      .returning();
    if (!user) return null;
    await auditAuth(tx, request, {
      action: 'portal.registered',
      actor: { type: 'customer', id: user.id },
      entityType: 'portal_user',
      entityId: user.id,
      metadata: { channel, smsConsent, language: input.language, unverifiedContactGiven: Boolean(second.email) },
    });
    if (smsConsent) {
      // Proof of text-message consent (TCPA): when, where and for which number.
      await auditAuth(tx, request, {
        action: 'consent.sms_granted',
        actor: { type: 'customer', id: user.id },
        entityType: 'portal_user',
        entityId: user.id,
        metadata: {
          source: 'client_app',
          phone: signIn.phone,
          userAgent: request.headers['user-agent']?.slice(0, 200) ?? null,
        },
      });
    }
    return user;
  });
  if (!created) return {};
  const code = await issueCode(db, ctx, { user: created, destination, channel, purpose: 'portal_signup' });
  return demoCodeFor(ctx, code);
}

export interface PortalSignInResult {
  user: PortalUserRow;
  /** Null for a rejected or disabled account: the code was right, but there is no session. */
  session: IssuedSession | null;
}

/** POST /auth/portal/verify-code. */
export async function verifyPortalCode(
  ctx: PortalAuthContext,
  input: { phone?: string | undefined; email?: string | undefined; code: string },
): Promise<PortalSignInResult> {
  const { db, config, request } = ctx;
  const { destination, channel } = destinationOf(input);

  // Only the newest code for the destination counts.
  const [otp] = await db
    .select()
    .from(otpCodes)
    .where(
      and(
        eq(otpCodes.destination, destination),
        inArray(otpCodes.purpose, ['portal_login', 'portal_signup']),
      ),
    )
    .orderBy(desc(otpCodes.createdAt))
    .limit(1);
  const now = new Date();
  if (!otp || otp.consumedAt || otp.expiresAt <= now || otp.attempts >= OTP_MAX_ATTEMPTS) {
    await auditAuth(db, request, {
      action: 'portal.login_failed',
      metadata: { reason: otp ? 'code_unusable' : 'no_code' },
    });
    throw invalidCode();
  }

  // Count the attempt before comparing, atomically, so parallel guesses can't exceed the limit.
  const reserved = await db
    .update(otpCodes)
    .set({ attempts: sql`${otpCodes.attempts} + 1` })
    .where(
      and(
        eq(otpCodes.id, otp.id),
        isNull(otpCodes.consumedAt),
        gt(otpCodes.expiresAt, now),
        sql`${otpCodes.attempts} < ${OTP_MAX_ATTEMPTS}`,
      ),
    )
    .returning({ attempts: otpCodes.attempts });
  if (!reserved.length) throw invalidCode();

  if (!safeEqual(otp.codeHash, codeHash(config.APP_HMAC_KEY, destination, input.code))) {
    await auditAuth(db, request, {
      action: 'portal.login_failed',
      metadata: { reason: 'wrong_code', attempt: reserved[0]!.attempts },
    });
    throw invalidCode();
  }

  return db.transaction(async (tx) => {
    const consumed = await tx
      .update(otpCodes)
      .set({ consumedAt: new Date() })
      .where(and(eq(otpCodes.id, otp.id), isNull(otpCodes.consumedAt)))
      .returning({ id: otpCodes.id });
    if (!consumed.length) throw invalidCode();
    const user = await findCodeUser(tx, input);
    if (!user) throw invalidCode();

    if (!SIGN_IN_STATUSES.includes(user.status)) {
      // The contact is theirs, but the office closed the account: say so, without a session.
      await auditAuth(tx, request, {
        action: 'portal.login_refused',
        entityType: 'portal_user',
        entityId: user.id,
        metadata: { status: user.status, channel },
      });
      return { user, session: null };
    }

    const firstSignIn = user.lastLoginAt === null;
    const [fresh] = await tx
      .update(portalUsers)
      .set({ lastLoginAt: new Date() })
      .where(eq(portalUsers.id, user.id))
      .returning();
    if (request.auth) await revokeSession(tx, request.auth.sessionId);
    const session = await createSession(tx, request, { subjectType: 'portal', subjectId: user.id });
    await auditAuth(tx, request, {
      action: 'portal.login_succeeded',
      actor: { type: 'customer', id: user.id },
      entityType: 'portal_user',
      entityId: user.id,
      metadata: { platform: session.platform, status: user.status, channel },
    });
    if (firstSignIn && user.status === 'pending') {
      // This contact is now verified: confirm the registration to it (and only to it).
      await notify(tx, {
        key: 'registration_received',
        portalUserId: user.id,
        to: channel === 'sms' ? { phone: destination, language: user.language } : { email: destination, language: user.language },
        channels: [channel],
        vars: { customerName: user.name },
        dedupeKey: `registration_received:${user.id}`,
        related: { type: 'portal_user', id: user.id },
      });
    }
    return { user: fresh!, session };
  });
}

export function portalSignInPayload(user: PortalUserRow) {
  return { who: toPortalWho(user), next: portalNextStep(user) };
}

const DELETED_MESSAGES: Record<Language, string> = {
  en: 'Your account has been deleted and you have been signed out. Records of past work, invoices and payments are kept as required by law.',
  es: 'Tu cuenta ha sido eliminada y se cerró tu sesión. Los registros de trabajos, facturas y pagos anteriores se conservan como exige la ley.',
};

/**
 * DELETE /auth/portal/account. The person's sign-in account is anonymized and
 * every session and push device removed. Business records (jobs, estimates,
 * invoices, payments) belong to the customer record and are kept.
 */
export async function deletePortalAccount(
  ctx: PortalAuthContext,
  auth: PortalAuth,
): Promise<{ message: string }> {
  const { db, request } = ctx;
  return db.transaction(async (tx) => {
    const [user] = await tx
      .select()
      .from(portalUsers)
      .where(eq(portalUsers.id, auth.portalUser.id))
      .for('update')
      .limit(1);
    if (!user || user.deletedAt) throw unauthorized();
    const now = new Date();
    const contacts = [user.phone, user.email].filter((v): v is string => Boolean(v));
    await tx
      .update(portalUsers)
      .set({
        status: 'deleted',
        deletedAt: now,
        name: 'Deleted user',
        phone: null,
        email: null,
        signupDetails: null,
        rejectedReason: null,
        smsConsent: false,
        smsConsentAt: now,
        smsConsentSource: 'account_deleted',
        canApprove: false,
      })
      .where(eq(portalUsers.id, user.id));
    const sessionsRevoked = await revokeAllSessions(tx, 'portal', user.id);
    await tx
      .delete(pushDevices)
      .where(and(eq(pushDevices.subjectType, 'portal'), eq(pushDevices.subjectId, user.id)));
    if (contacts.length) {
      await tx
        .update(otpCodes)
        .set({ consumedAt: now })
        .where(and(inArray(otpCodes.destination, contacts), isNull(otpCodes.consumedAt)));
    }
    await auditAuth(tx, request, {
      action: 'portal.account_deleted',
      entityType: 'portal_user',
      entityId: user.id,
      metadata: { customerId: user.customerId, previousStatus: user.status, sessionsRevoked },
    });
    return { message: DELETED_MESSAGES[user.language] };
  });
}
