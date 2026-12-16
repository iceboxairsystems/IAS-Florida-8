/**
 * Staff sign-in: password, two-step verification (TOTP + recovery codes),
 * invites and password resets.
 */
import { and, count, eq, gt, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import {
  RECOVERY_CODE_COUNT,
  STAFF_INVITE_TTL_HOURS,
  STAFF_RESET_TTL_MINUTES,
  type SessionNextStep,
  type StaffWho,
} from '@ias/shared';
import type { AppConfig } from '../../config';
import type { Database, DbOrTx } from '../../db/client';
import { actionTokens, staffUsers } from '../../db/schema';
import { decrypt, encrypt, sha256Hex } from '../../lib/crypto';
import { badRequest, conflict, unauthorized } from '../../lib/errors';
import {
  assertPasswordPolicy,
  hashPassword,
  needsRehash,
  verifyPassword,
} from '../../lib/password';
import { generateTotpSecret, totpUri, verifyTotp } from '../../lib/totp';
import { notify } from '../notifications/service';
import type { StaffAuth } from '../../plugins/auth';
import {
  accountLocked,
  actionLink,
  auditAuth,
  clearFailedAttempts,
  consumeActionToken,
  createActionToken,
  findActionToken,
  generateRecoveryCode,
  invalidCredentials,
  invalidMfaCode,
  recoveryCodeHash,
  reserveStaffAttempt,
} from './common';
import { mfaRequiredFor, staffNextStep, toStaffWho } from './dto';
import { RESET_EMAILS_PER_HOUR, type UnknownAccountThrottle } from './limits';
import {
  createSession,
  revokeAllSessions,
  revokeSession,
  rotateSession,
  type IssuedSession,
} from './sessions';

export const TOTP_ISSUER = 'IAS Florida';

type StaffRow = typeof staffUsers.$inferSelect;

export interface StaffAuthContext {
  db: Database;
  config: AppConfig;
  request: FastifyRequest;
}

export interface StaffSignInResult {
  staff: StaffRow;
  session: IssuedSession;
  who: StaffWho;
  next: SessionNextStep;
}

async function loadStaff(db: DbOrTx, id: string): Promise<StaffRow> {
  const [staff] = await db.select().from(staffUsers).where(eq(staffUsers.id, id)).limit(1);
  if (!staff || !staff.active) throw unauthorized();
  return staff;
}

/** Two-step verification is needed when the role requires it or the person turned it on. */
function needsMfa(staff: StaffRow): boolean {
  return mfaRequiredFor(staff.role) || staff.totpEnabled;
}

/** Starts a session after a successful first factor (password or invite link). */
async function startStaffSession(
  tx: DbOrTx,
  request: FastifyRequest,
  staff: StaffRow,
): Promise<{ session: IssuedSession; mfaPending: boolean }> {
  const mfaPending = needsMfa(staff);
  // Session fixation hygiene: whatever session the browser presented is ended.
  if (request.auth) await revokeSession(tx, request.auth.sessionId);
  const session = await createSession(tx, request, {
    subjectType: 'staff',
    subjectId: staff.id,
    mfaPending,
  });
  return { session, mfaPending };
}

// ---------------------------------------------------------------------------
// Password sign-in
// ---------------------------------------------------------------------------

export async function staffLogin(
  ctx: StaffAuthContext & { throttle: UnknownAccountThrottle },
  input: { email: string; password: string },
): Promise<StaffSignInResult> {
  const { db, request } = ctx;
  const [staff] = await db
    .select()
    .from(staffUsers)
    .where(eq(staffUsers.email, input.email))
    .limit(1);

  if (!staff) {
    // Same work and same answers as for a real account: a full argon2 check and an emulated lockout.
    const emulated = ctx.throttle.reserve(sha256Hex(`login:${input.email}`));
    await verifyPassword(null, input.password);
    await auditAuth(db, request, {
      action: 'auth.login_failed',
      metadata: { reason: 'unknown_account' },
    });
    // The attempt that "locks" answers locked too, exactly like a real account does.
    throw !emulated.allowed || emulated.locksOnFailure
      ? accountLocked(emulated.lockedUntil)
      : invalidCredentials();
  }

  const reservation = await reserveStaffAttempt(db, staff.id);
  if (!reservation.allowed) {
    await verifyPassword(null, input.password);
    await auditAuth(db, request, {
      action: 'auth.login_failed',
      entityType: 'staff_user',
      entityId: staff.id,
      metadata: { reason: 'locked' },
    });
    throw accountLocked(reservation.lockedUntil);
  }

  const passwordOk = await verifyPassword(staff.passwordHash, input.password);
  if (!passwordOk || !staff.active) {
    const reason = !staff.passwordHash
      ? 'invite_not_accepted'
      : !passwordOk
        ? 'bad_password'
        : 'inactive';
    await auditAuth(db, request, {
      action: 'auth.login_failed',
      entityType: 'staff_user',
      entityId: staff.id,
      metadata: { reason },
    });
    if (reservation.locksOnFailure) {
      await auditAuth(db, request, {
        action: 'auth.lockout',
        entityType: 'staff_user',
        entityId: staff.id,
        metadata: { stage: 'password' },
      });
      // Tell the person now that the account is locked, so a right password is not wasted on it.
      throw accountLocked(reservation.lockedUntil);
    }
    throw invalidCredentials();
  }

  const rehash = needsRehash(staff.passwordHash!) ? await hashPassword(input.password) : null;

  return db.transaction(async (tx) => {
    await tx
      .update(staffUsers)
      .set({
        failedLoginCount: 0,
        lockedUntil: null,
        ...(needsMfa(staff) ? {} : { lastLoginAt: new Date() }),
        ...(rehash ? { passwordHash: rehash } : {}),
      })
      .where(eq(staffUsers.id, staff.id));
    const { session, mfaPending } = await startStaffSession(tx, request, staff);
    await auditAuth(tx, request, {
      action: 'auth.login_succeeded',
      actor: { type: 'staff', id: staff.id },
      entityType: 'staff_user',
      entityId: staff.id,
      metadata: {
        platform: session.platform,
        mfa: mfaPending ? (staff.totpEnabled ? 'verify' : 'setup') : 'not_required',
      },
    });
    return {
      staff,
      session,
      who: toStaffWho(staff, { mfaPending }),
      next: staffNextStep(staff, { mfaPending }),
    };
  });
}

// ---------------------------------------------------------------------------
// Two-step verification
// ---------------------------------------------------------------------------

/**
 * Starts setting up the authenticator app. While two-step verification is
 * pending after sign-in no password is asked (it was just entered); from a
 * fully signed-in session the current password is required, so a stolen
 * session can't replace the authenticator.
 */
export async function mfaSetup(
  ctx: StaffAuthContext,
  auth: StaffAuth,
  input: { password?: string | undefined },
): Promise<{ secret: string; otpauthUri: string; issuer: string; accountName: string }> {
  const { db, config, request } = ctx;
  const staff = await loadStaff(db, auth.staff.id);
  if (auth.mfaPending) {
    if (staff.totpEnabled)
      throw conflict('Two-step verification is already set up. Enter the code from your app.');
  } else {
    await confirmPassword(ctx, staff, input.password);
  }
  const secret = generateTotpSecret();
  await db
    .update(staffUsers)
    .set({ totpPendingSecretEnc: encrypt(config.APP_ENCRYPTION_KEY, secret) })
    .where(eq(staffUsers.id, staff.id));
  await auditAuth(db, request, {
    action: 'auth.mfa_setup_started',
    entityType: 'staff_user',
    entityId: staff.id,
    metadata: { replacing: staff.totpEnabled },
  });
  return {
    secret,
    otpauthUri: totpUri({ secret, accountName: staff.email, issuer: TOTP_ISSUER }),
    issuer: TOTP_ISSUER,
    accountName: staff.email,
  };
}

/** Step-up check of the current password; failures count toward the lockout. */
async function confirmPassword(
  ctx: StaffAuthContext,
  staff: StaffRow,
  password: string | undefined,
): Promise<void> {
  if (!password)
    throw badRequest('Enter your password to continue', { password: ['Enter your password'] });
  const reservation = await reserveStaffAttempt(ctx.db, staff.id);
  if (!reservation.allowed) throw accountLocked(reservation.lockedUntil);
  const ok = await verifyPassword(staff.passwordHash, password);
  if (!ok) {
    await auditAuth(ctx.db, ctx.request, {
      action: 'auth.password_check_failed',
      entityType: 'staff_user',
      entityId: staff.id,
    });
    if (reservation.locksOnFailure) {
      await revokeAllSessions(ctx.db, 'staff', staff.id);
      await auditAuth(ctx.db, ctx.request, {
        action: 'auth.lockout',
        entityType: 'staff_user',
        entityId: staff.id,
        metadata: { stage: 'password_confirmation' },
      });
      throw accountLocked(reservation.lockedUntil);
    }
    throw badRequest('Your password is incorrect', { password: ['Your password is incorrect'] });
  }
  await clearFailedAttempts(ctx.db, staff.id);
}

/**
 * Confirms the new authenticator with a code, turns two-step verification on,
 * returns fresh recovery codes (shown once) and replaces the session; every
 * other session of the person is signed out.
 */
export async function mfaEnable(
  ctx: StaffAuthContext,
  auth: StaffAuth,
  input: { code: string },
): Promise<StaffSignInResult & { recoveryCodes: string[] }> {
  const { db, config, request } = ctx;
  const staff = await loadStaff(db, auth.staff.id);
  if (!staff.totpPendingSecretEnc) throw conflict('Start the two-step verification setup first');
  if (auth.mfaPending && staff.totpEnabled)
    throw conflict('Two-step verification is already set up');
  const secret = decrypt(config.APP_ENCRYPTION_KEY, staff.totpPendingSecretEnc);
  const step = verifyTotp(secret, input.code);
  if (step === null) {
    await auditAuth(db, request, {
      action: 'auth.mfa_enable_failed',
      entityType: 'staff_user',
      entityId: staff.id,
    });
    throw invalidMfaCode();
  }

  const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(staffUsers)
      .set({
        totpSecretEnc: staff.totpPendingSecretEnc,
        totpPendingSecretEnc: null,
        totpEnabled: true,
        totpEnabledAt: new Date(),
        totpLastUsedStep: step,
        recoveryCodeHashes: recoveryCodes.map((c) =>
          recoveryCodeHash(config.APP_HMAC_KEY, staff.id, c),
        ),
        failedLoginCount: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
      })
      // Optimistic check: the secret confirmed is still the one being set up.
      .where(
        and(
          eq(staffUsers.id, staff.id),
          eq(staffUsers.totpPendingSecretEnc, staff.totpPendingSecretEnc!),
        ),
      )
      .returning();
    const fresh = updated[0];
    if (!fresh) throw conflict('The setup changed in the meantime. Start again.');
    await revokeAllSessions(tx, 'staff', staff.id, { exceptSessionId: auth.sessionId });
    const session = await rotateSession(tx, request, {
      currentSessionId: auth.sessionId,
      subjectType: 'staff',
      subjectId: staff.id,
    });
    await auditAuth(tx, request, {
      action: 'auth.mfa_enabled',
      entityType: 'staff_user',
      entityId: staff.id,
      metadata: { replaced: staff.totpEnabled, platform: session.platform },
    });
    return {
      staff: fresh,
      session,
      who: toStaffWho(fresh, { mfaPending: false }),
      next: 'done' as const,
      recoveryCodes,
    };
  });
}

/** Accepts a TOTP code only once: claims its time step atomically. */
async function claimTotpStep(db: DbOrTx, staffUserId: string, step: number): Promise<boolean> {
  const rows = await db
    .update(staffUsers)
    .set({ totpLastUsedStep: step })
    .where(
      and(
        eq(staffUsers.id, staffUserId),
        sql`(${staffUsers.totpLastUsedStep} IS NULL OR ${staffUsers.totpLastUsedStep} < ${step})`,
      ),
    )
    .returning({ id: staffUsers.id });
  return rows.length === 1;
}

/** Removes one recovery code atomically; false if it wasn't there (wrong or already used). */
async function consumeRecoveryCode(
  db: DbOrTx,
  staffUserId: string,
  hash: string,
): Promise<number | null> {
  const rows = await db
    .update(staffUsers)
    .set({ recoveryCodeHashes: sql`array_remove(${staffUsers.recoveryCodeHashes}, ${hash})` })
    .where(
      and(eq(staffUsers.id, staffUserId), sql`${hash} = ANY(${staffUsers.recoveryCodeHashes})`),
    )
    .returning({ left: staffUsers.recoveryCodeHashes });
  return rows.length ? (rows[0]!.left?.length ?? 0) : null;
}

/** Checks a TOTP code for a person with two-step verification on (with replay protection). */
async function checkTotp(ctx: StaffAuthContext, staff: StaffRow, code: string): Promise<boolean> {
  if (!staff.totpSecretEnc) return false;
  const secret = decrypt(ctx.config.APP_ENCRYPTION_KEY, staff.totpSecretEnc);
  const step = verifyTotp(secret, code, { afterStep: staff.totpLastUsedStep });
  return step !== null && (await claimTotpStep(ctx.db, staff.id, step));
}

/**
 * Second step of sign-in. Wrong codes count toward the same lockout as wrong
 * passwords; when the account locks, this half-signed-in session is ended.
 */
export async function mfaVerify(
  ctx: StaffAuthContext,
  auth: StaffAuth,
  input: { code?: string | undefined; recoveryCode?: string | undefined },
): Promise<StaffSignInResult> {
  const { db, config, request } = ctx;
  if (!auth.mfaPending) throw conflict('Two-step verification is already complete');
  const staff = await loadStaff(db, auth.staff.id);
  if (!staff.totpEnabled || !staff.totpSecretEnc)
    throw conflict('Set up two-step verification first');

  const reservation = await reserveStaffAttempt(db, staff.id);
  if (!reservation.allowed) {
    await revokeSession(db, auth.sessionId);
    throw accountLocked(reservation.lockedUntil);
  }

  let ok = false;
  let recoveryCodesLeft: number | null = null;
  const method = input.code !== undefined ? 'totp' : 'recovery_code';
  if (input.code !== undefined) {
    ok = await checkTotp(ctx, staff, input.code);
  } else if (input.recoveryCode !== undefined) {
    recoveryCodesLeft = await consumeRecoveryCode(
      db,
      staff.id,
      recoveryCodeHash(config.APP_HMAC_KEY, staff.id, input.recoveryCode),
    );
    ok = recoveryCodesLeft !== null;
  }

  if (!ok) {
    await auditAuth(db, request, {
      action: 'auth.mfa_failed',
      entityType: 'staff_user',
      entityId: staff.id,
      metadata: { method },
    });
    if (reservation.locksOnFailure) {
      await revokeSession(db, auth.sessionId);
      await auditAuth(db, request, {
        action: 'auth.lockout',
        entityType: 'staff_user',
        entityId: staff.id,
        metadata: { stage: 'mfa' },
      });
      throw accountLocked(reservation.lockedUntil);
    }
    throw invalidMfaCode();
  }

  return db.transaction(async (tx) => {
    const [fresh] = await tx
      .update(staffUsers)
      .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() })
      .where(eq(staffUsers.id, staff.id))
      .returning();
    const session = await rotateSession(tx, request, {
      currentSessionId: auth.sessionId,
      subjectType: 'staff',
      subjectId: staff.id,
    });
    await auditAuth(tx, request, {
      action: 'auth.mfa_verified',
      entityType: 'staff_user',
      entityId: staff.id,
      metadata: {
        method,
        platform: session.platform,
        ...(recoveryCodesLeft !== null ? { recoveryCodesLeft } : {}),
      },
    });
    return {
      staff: fresh!,
      session,
      who: toStaffWho(fresh!, { mfaPending: false }),
      next: 'done' as const,
    };
  });
}

/** New set of recovery codes (the old ones stop working). Needs a current authenticator code. */
export async function regenerateRecoveryCodes(
  ctx: StaffAuthContext,
  auth: StaffAuth,
  input: { code: string },
): Promise<string[]> {
  const { db, config, request } = ctx;
  const staff = await loadStaff(db, auth.staff.id);
  if (!staff.totpEnabled) throw conflict('Turn on two-step verification first');
  const reservation = await reserveStaffAttempt(db, staff.id);
  if (!reservation.allowed) throw accountLocked(reservation.lockedUntil);
  if (!(await checkTotp(ctx, staff, input.code))) {
    await auditAuth(db, request, {
      action: 'auth.mfa_failed',
      entityType: 'staff_user',
      entityId: staff.id,
      metadata: { method: 'totp', purpose: 'recovery_codes' },
    });
    if (reservation.locksOnFailure) {
      await revokeAllSessions(db, 'staff', staff.id);
      await auditAuth(db, request, {
        action: 'auth.lockout',
        entityType: 'staff_user',
        entityId: staff.id,
        metadata: { stage: 'recovery_codes' },
      });
      throw accountLocked(reservation.lockedUntil);
    }
    throw invalidMfaCode();
  }
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
  await db.transaction(async (tx) => {
    await tx
      .update(staffUsers)
      .set({
        recoveryCodeHashes: codes.map((c) => recoveryCodeHash(config.APP_HMAC_KEY, staff.id, c)),
        failedLoginCount: 0,
        lockedUntil: null,
      })
      .where(eq(staffUsers.id, staff.id));
    await auditAuth(tx, request, {
      action: 'auth.recovery_codes_regenerated',
      entityType: 'staff_user',
      entityId: staff.id,
    });
  });
  return codes;
}

/**
 * Turns two-step verification off for a person (owner action from the team
 * module, or the break-glass CLI). Signs them out everywhere; owner and
 * dispatcher must set it up again at their next sign-in.
 */
export async function resetStaffMfa(db: DbOrTx, staffUserId: string): Promise<void> {
  await db
    .update(staffUsers)
    .set({
      totpEnabled: false,
      totpSecretEnc: null,
      totpPendingSecretEnc: null,
      totpLastUsedStep: null,
      totpEnabledAt: null,
      recoveryCodeHashes: null,
    })
    .where(eq(staffUsers.id, staffUserId));
  await revokeAllSessions(db, 'staff', staffUserId);
}

// ---------------------------------------------------------------------------
// Invites and password resets
// ---------------------------------------------------------------------------

/** Role names as shown in invite emails. */
const ROLE_LABELS: Record<StaffRow['role'], Record<StaffRow['language'], string>> = {
  owner: { en: 'Owner', es: 'Dueño' },
  dispatcher: { en: 'Dispatcher', es: 'Despachador' },
  technician: { en: 'Technician', es: 'Técnico' },
};

/**
 * Emails an invite link (72 h, single use) so a new team member chooses a
 * password. Earlier invite links stop working.
 */
export async function sendStaffInvite(
  db: DbOrTx,
  config: AppConfig,
  request: FastifyRequest | null,
  staff: Pick<StaffRow, 'id' | 'name' | 'email' | 'language' | 'role'>,
): Promise<void> {
  const { token } = await createActionToken(db, staff.id, 'staff_invite');
  await db.update(staffUsers).set({ invitedAt: new Date() }).where(eq(staffUsers.id, staff.id));
  const inviter = request?.auth?.kind === 'staff' ? request.auth.staff.name : TOTP_ISSUER;
  await notify(db, {
    key: 'staff_invite',
    to: { email: staff.email, language: staff.language },
    channels: ['email'],
    vars: {
      staffName: staff.name,
      inviterName: inviter,
      role: ROLE_LABELS[staff.role][staff.language],
      link: actionLink(config, 'staff_invite', token),
      expiresText:
        staff.language === 'es'
          ? `${STAFF_INVITE_TTL_HOURS} horas`
          : `${STAFF_INVITE_TTL_HOURS} hours`,
    },
    related: { type: 'staff_user', id: staff.id },
  });
  await auditAuth(db, request, {
    action: 'staff.invited',
    entityType: 'staff_user',
    entityId: staff.id,
  });
}

/** Sets a password from an invite link; signs the person in (two-step setup comes next for owner/dispatcher). */
export async function acceptInvite(
  ctx: StaffAuthContext,
  input: { token: string; password: string },
): Promise<StaffSignInResult> {
  const { db, request } = ctx;
  const invalid = () =>
    badRequest('This invite link is not valid or has expired. Ask the owner to send a new one.');
  const found = await findActionToken(db, input.token, 'staff_invite');
  if (!found || !found.staff.active || found.staff.passwordHash) throw invalid();
  assertPasswordPolicy(input.password, { email: found.staff.email, name: found.staff.name });
  const passwordHash = await hashPassword(input.password);

  return db.transaction(async (tx) => {
    if (!(await consumeActionToken(tx, found.token.id, found.staff.id))) throw invalid();
    const [staff] = await tx
      .update(staffUsers)
      .set({ passwordHash, passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null })
      .where(and(eq(staffUsers.id, found.staff.id), sql`${staffUsers.passwordHash} IS NULL`))
      .returning();
    if (!staff) throw invalid();
    await revokeAllSessions(tx, 'staff', staff.id);
    const { session, mfaPending } = await startStaffSession(tx, request, staff);
    if (!mfaPending)
      await tx
        .update(staffUsers)
        .set({ lastLoginAt: new Date() })
        .where(eq(staffUsers.id, staff.id));
    await auditAuth(tx, request, {
      action: 'auth.invite_accepted',
      actor: { type: 'staff', id: staff.id },
      entityType: 'staff_user',
      entityId: staff.id,
      metadata: { platform: session.platform },
    });
    return {
      staff,
      session,
      who: toStaffWho(staff, { mfaPending }),
      next: staffNextStep(staff, { mfaPending }),
    };
  });
}

/** Emails a reset link (1 h) if an active account exists. The caller always answers the same way. */
export async function requestPasswordReset(
  ctx: StaffAuthContext,
  input: { email: string },
): Promise<void> {
  const { db, config, request } = ctx;
  const [staff] = await db
    .select()
    .from(staffUsers)
    .where(and(eq(staffUsers.email, input.email), eq(staffUsers.active, true)))
    .limit(1);
  if (!staff) return;
  await db.transaction(async (tx) => {
    // Serialize per account so the hourly cap holds under parallel requests.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`reset:${staff.id}`}, 0))`,
    );
    const [recent] = await tx
      .select({ n: count() })
      .from(actionTokens)
      .where(
        and(
          eq(actionTokens.staffUserId, staff.id),
          eq(actionTokens.purpose, 'staff_password_reset'),
          gt(actionTokens.createdAt, new Date(Date.now() - 60 * 60 * 1000)),
        ),
      );
    if ((recent?.n ?? 0) >= RESET_EMAILS_PER_HOUR) {
      await auditAuth(tx, request, {
        action: 'auth.password_reset_throttled',
        entityType: 'staff_user',
        entityId: staff.id,
      });
      return;
    }
    const { token } = await createActionToken(tx, staff.id, 'staff_password_reset');
    await notify(tx, {
      key: 'staff_password_reset',
      to: { email: staff.email, language: staff.language },
      channels: ['email'],
      vars: {
        staffName: staff.name,
        link: actionLink(config, 'staff_password_reset', token),
        minutes: STAFF_RESET_TTL_MINUTES,
      },
      related: { type: 'staff_user', id: staff.id },
    });
    await auditAuth(tx, request, {
      action: 'auth.password_reset_requested',
      entityType: 'staff_user',
      entityId: staff.id,
    });
  });
}

/** Sets a new password from a reset link, unlocks the account and signs out every session. */
export async function resetPassword(
  ctx: StaffAuthContext,
  input: { token: string; password: string },
): Promise<void> {
  const { db, request } = ctx;
  const invalid = () =>
    badRequest('This reset link is not valid or has expired. Request a new one.');
  const found = await findActionToken(db, input.token, 'staff_password_reset');
  if (!found || !found.staff.active) throw invalid();
  assertPasswordPolicy(input.password, { email: found.staff.email, name: found.staff.name });
  const passwordHash = await hashPassword(input.password);
  await db.transaction(async (tx) => {
    if (!(await consumeActionToken(tx, found.token.id, found.staff.id))) throw invalid();
    await tx
      .update(staffUsers)
      .set({ passwordHash, passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null })
      .where(eq(staffUsers.id, found.staff.id));
    const revoked = await revokeAllSessions(tx, 'staff', found.staff.id);
    await auditAuth(tx, request, {
      action: 'auth.password_reset',
      actor: { type: 'staff', id: found.staff.id },
      entityType: 'staff_user',
      entityId: found.staff.id,
      metadata: { sessionsRevoked: revoked },
    });
  });
}

/**
 * Changes the signed-in person's own password (needs the current one).
 * Other sessions are signed out; this one stays.
 */
export async function changeOwnPassword(
  ctx: StaffAuthContext,
  auth: StaffAuth,
  input: { currentPassword: string; newPassword: string },
): Promise<void> {
  const { db, request } = ctx;
  const staff = await loadStaff(db, auth.staff.id);
  const reservation = await reserveStaffAttempt(db, staff.id);
  if (!reservation.allowed) throw accountLocked(reservation.lockedUntil);
  if (!(await verifyPassword(staff.passwordHash, input.currentPassword))) {
    await auditAuth(db, request, {
      action: 'auth.password_check_failed',
      entityType: 'staff_user',
      entityId: staff.id,
    });
    if (reservation.locksOnFailure) {
      await revokeAllSessions(db, 'staff', staff.id);
      await auditAuth(db, request, {
        action: 'auth.lockout',
        entityType: 'staff_user',
        entityId: staff.id,
        metadata: { stage: 'password_change' },
      });
      throw accountLocked(reservation.lockedUntil);
    }
    throw badRequest('Your current password is incorrect', {
      currentPassword: ['Your current password is incorrect'],
    });
  }
  await clearFailedAttempts(db, staff.id);
  assertPasswordPolicy(input.newPassword, { email: staff.email, name: staff.name }, 'newPassword');
  if (await verifyPassword(staff.passwordHash, input.newPassword)) {
    throw badRequest('Choose a password different from the current one', {
      newPassword: ['Choose a different password'],
    });
  }
  const passwordHash = await hashPassword(input.newPassword);
  await db.transaction(async (tx) => {
    await tx
      .update(staffUsers)
      .set({ passwordHash, passwordChangedAt: new Date() })
      .where(eq(staffUsers.id, staff.id));
    const revoked = await revokeAllSessions(tx, 'staff', staff.id, {
      exceptSessionId: auth.sessionId,
    });
    await auditAuth(tx, request, {
      action: 'auth.password_changed',
      entityType: 'staff_user',
      entityId: staff.id,
      metadata: { otherSessionsRevoked: revoked },
    });
  });
}
