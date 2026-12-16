/**
 * API contract: auth (sign-in for staff and customers, sessions, two-step
 * verification, invites and password resets).
 *
 * Sessions
 * - Web: the API sets the HttpOnly cookie `ias_session`; the token is never in
 *   the JSON. Send `X-Requested-With: ias-app` on every request (the shared
 *   client does).
 * - iPhone/Android (Capacitor): send `X-Client-Platform: ios|android`; sign-in
 *   responses then include `token`, which the app keeps in secure storage and
 *   sends as `Authorization: Bearer <token>`. A request that carries a web
 *   Origin never receives a token, even with that header.
 *
 * Errors the apps should handle
 * - 401 `unauthorized`: not signed in / session ended -> sign-in screen.
 * - 401 `mfa_required`: signed in with password but two-step verification is
 *   pending -> look at `GET /auth/me` `next` (`mfa_setup` or `mfa_verify`).
 * - 403 `forbidden` from portal routes while the account `status` is `pending`.
 * - 400 with `fields.code` when a typed code is wrong (the session stays valid).
 * - 429 `rate_limited`: too many attempts; show the message.
 */
import { z } from 'zod';
import type { Language, PortalUserStatus, StaffRole } from '../enums';
import type { Permission } from '../permissions';
import { emailSchema, languageSchema, usPhoneSchema } from './common';

// ---------------------------------------------------------------------------
// Platforms and links
// ---------------------------------------------------------------------------

export const CLIENT_PLATFORM_HEADER = 'X-Client-Platform';
export const CLIENT_PLATFORMS = ['web', 'ios', 'android'] as const;
export type ClientPlatform = (typeof CLIENT_PLATFORMS)[number];

/**
 * Origins used by the Capacitor apps (iOS: capacitor://localhost, Android:
 * https://localhost). Only requests without an Origin or with one of these can
 * receive a bearer token.
 */
export const NATIVE_APP_ORIGINS: readonly string[] = [
  'capacitor://localhost',
  'ionic://localhost',
  'https://localhost',
  'http://localhost',
];

/** Team app pages opened from emailed links. The token travels in the URL fragment: `#token=...`. */
export const STAFF_ACCEPT_INVITE_PATH = '/accept-invite';
export const STAFF_RESET_PASSWORD_PATH = '/reset-password';

/** Reads the single-use token from `location.hash` (`#token=...`). */
export function actionTokenFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const token = params.get('token');
  return token && /^[A-Za-z0-9_-]{32,128}$/.test(token) ? token : null;
}

export const OTP_CODE_LENGTH = 6;
export const OTP_TTL_MINUTES = 10;
export const RECOVERY_CODE_COUNT = 10;
export const STAFF_INVITE_TTL_HOURS = 72;
export const STAFF_RESET_TTL_MINUTES = 60;

// ---------------------------------------------------------------------------
// Password policy (the API is authoritative; the apps use it for live hints)
// ---------------------------------------------------------------------------

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export const PASSWORD_PROBLEMS = ['too_short', 'too_long', 'personal_info', 'too_common'] as const;
export type PasswordProblem = (typeof PASSWORD_PROBLEMS)[number];

export const PASSWORD_PROBLEM_MESSAGES: Record<PasswordProblem, Record<Language, string>> = {
  too_short: {
    en: `Use at least ${PASSWORD_MIN_LENGTH} characters.`,
    es: `Usa al menos ${PASSWORD_MIN_LENGTH} caracteres.`,
  },
  too_long: {
    en: `Use at most ${PASSWORD_MAX_LENGTH} characters.`,
    es: `Usa como máximo ${PASSWORD_MAX_LENGTH} caracteres.`,
  },
  personal_info: {
    en: "Don't use your name or email in your password.",
    es: 'No uses tu nombre ni tu correo en la contraseña.',
  },
  too_common: {
    en: 'This password is too common or too easy to guess. Try a short phrase of unrelated words.',
    es: 'Esta contraseña es muy común o fácil de adivinar. Prueba con una frase corta de palabras sin relación.',
  },
};

/**
 * Small embedded list of the most common passwords and their base words, plus
 * words specific to this business. Compared after lower-casing and removing
 * digits and symbols, so "Password2024!" and "Miami12345678" are rejected.
 */
const COMMON_PASSWORD_WORDS = new Set([
  'password',
  'passw',
  'passwd',
  'pass',
  'pwd',
  'contrasena',
  'contraseña',
  'clave',
  'secret',
  'secreto',
  'qwerty',
  'qwertyuiop',
  'qwertyui',
  'asdf',
  'asdfgh',
  'asdfghjkl',
  'zxcvbn',
  'zxcvbnm',
  'qazwsx',
  'qazwsxedc',
  'qwer',
  'qwe',
  'abc',
  'abcd',
  'abcdef',
  'abcdefg',
  'abcdefgh',
  'abcdefghijkl',
  'iloveu',
  'ilove',
  'letmein',
  'welcome',
  'welcomeback',
  'bienvenido',
  'bienvenida',
  'hello',
  'hola',
  'holamundo',
  'helloworld',
  'admin',
  'administrator',
  'administrador',
  'root',
  'user',
  'usuario',
  'login',
  'changeme',
  'default',
  'test',
  'iloveyou',
  'teamo',
  'tequiero',
  'loveyou',
  'love',
  'amor',
  'princess',
  'princesa',
  'sunshine',
  'monkey',
  'dragon',
  'master',
  'shadow',
  'superman',
  'batman',
  'football',
  'futbol',
  'soccer',
  'baseball',
  'basketball',
  'trustno',
  'whatever',
  'freedom',
  'starwars',
  'pokemon',
  'computer',
  'internet',
  'samsung',
  'iphone',
  'google',
  'michael',
  'jennifer',
  'jessica',
  'daniel',
  'charlie',
  'jordan',
  'maria',
  'jose',
  'carlos',
  'luis',
  'summer',
  'winter',
  'spring',
  'autumn',
  'verano',
  'invierno',
  'january',
  'december',
  'enero',
  'diciembre',
  'monday',
  'friday',
  'lunes',
  'viernes',
  'mustang',
  'ferrari',
  'cheese',
  'chocolate',
  'cookie',
  'flower',
  'company',
  'empresa',
  'office',
  'oficina',
  'business',
  'service',
  'servicio',
  'customer',
  'cliente',
  'iasflorida',
  'ias',
  'iasfl',
  'icebox',
  'iceboxair',
  'iceboxairsystems',
  'airsystems',
  'florida',
  'miami',
  'miamidade',
  'broward',
  'miamiheat',
  'heat',
  'dolphins',
  'marlins',
  'hvac',
  'aircondition',
  'airconditioning',
  'airconditioner',
  'aire',
  'aireacondicionado',
  'cool',
  'cooling',
  'cold',
  'coldsnap',
  'deepfreeze',
  'glacier',
  'freeze',
  'frio',
  'technician',
  'tecnico',
  'dispatcher',
  'despachador',
  'owner',
  'dueno',
  'housecall',
  'housecallpro',
  'team',
  'equipo',
]);

const FREE_MAIL_DOMAINS = new Set([
  'gmail',
  'googlemail',
  'yahoo',
  'hotmail',
  'outlook',
  'live',
  'msn',
  'icloud',
  'me',
  'aol',
  'proton',
  'protonmail',
]);

const SEQUENCES = [
  '0123456789012345678901234567890',
  '9876543210987654321098765432109',
  'abcdefghijklmnopqrstuvwxyz',
  'qwertyuiopasdfghjklzxcvbnm',
];

function normalizeForPolicy(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Returns every rule the password breaks (empty array = acceptable).
 * `email` and `name` are the account's, so they can't be part of the password.
 */
export function passwordProblems(
  password: string,
  context: { email?: string | null; name?: string | null } = {},
): PasswordProblem[] {
  const problems: PasswordProblem[] = [];
  const length = [...password].length;
  if (length < PASSWORD_MIN_LENGTH) problems.push('too_short');
  if (length > PASSWORD_MAX_LENGTH) problems.push('too_long');

  const lower = normalizeForPolicy(password);
  const alnum = lower.replace(/[^a-z0-9]/g, '');
  const letters = lower.replace(/[^a-z]/g, '');

  const personal: string[] = [];
  if (context.email) {
    const normalizedEmail = normalizeForPolicy(context.email);
    const [local = '', domain = ''] = normalizedEmail.split('@');
    personal.push(local.replace(/[^a-z0-9]/g, ''), ...local.split(/[^a-z0-9]+/));
    const domainName = domain.split('.')[0] ?? '';
    if (!FREE_MAIL_DOMAINS.has(domainName)) personal.push(domainName);
  }
  if (context.name) personal.push(...normalizeForPolicy(context.name).split(/[^a-z0-9]+/));
  if (personal.some((part) => part.length >= 4 && alnum.includes(part)))
    problems.push('personal_info');

  const digits = lower.replace(/[^0-9]/g, '');
  const isCommon =
    COMMON_PASSWORD_WORDS.has(alnum) ||
    COMMON_PASSWORD_WORDS.has(letters) ||
    (alnum.length >= 6 && SEQUENCES.some((s) => s.includes(alnum))) ||
    (letters.length <= 3 && digits.length >= 6 && SEQUENCES.some((s) => s.includes(digits))) ||
    new Set(lower).size < 5;
  if (isCommon) problems.push('too_common');
  return problems;
}

// ---------------------------------------------------------------------------
// Request schemas
// ---------------------------------------------------------------------------

/** Treats "" and null as "not provided" (handy for optional form fields). */
const blankToUndefined = (value: unknown) => (value === '' || value === null ? undefined : value);

/** Sign-in password: any length (the policy only applies when setting one). */
export const loginPasswordSchema = z.string().min(1, 'Enter your password').max(1024);
/** New password: length here; the rest of the policy is checked by the API with the account's name and email. */
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, PASSWORD_PROBLEM_MESSAGES.too_short.en)
  .max(PASSWORD_MAX_LENGTH, PASSWORD_PROBLEM_MESSAGES.too_long.en);

/** 6-digit authenticator code; spaces are ignored ("123 456"). */
export const totpCodeSchema = z
  .string()
  .max(20)
  .transform((v) => v.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'));

/** One-time recovery code, e.g. "k7m2p-x9qrt" (case, spaces and dashes ignored). */
export const recoveryCodeSchema = z
  .string()
  .max(40)
  .transform((v) => v.toLowerCase().replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^[a-z0-9]{10}$/, 'Enter one of your recovery codes'));

/** Code received by text or email. */
export const otpCodeSchema = z
  .string()
  .max(20)
  .transform((v) => v.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, `Enter the ${OTP_CODE_LENGTH}-digit code`));

/** Single-use token from an invite or reset link. */
export const actionTokenSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{32,128}$/, 'This link is not valid');

export const staffLoginSchema = z.object({
  email: emailSchema,
  password: loginPasswordSchema,
});
export type StaffLoginInput = z.input<typeof staffLoginSchema>;

/** `password` is required when the session is already fully signed in (re-enrolling or enabling voluntarily). */
export const mfaSetupSchema = z.object({
  password: loginPasswordSchema.optional(),
});
export type MfaSetupInput = z.input<typeof mfaSetupSchema>;

export const mfaEnableSchema = z.object({ code: totpCodeSchema });
export type MfaEnableInput = z.input<typeof mfaEnableSchema>;

/** Either the authenticator `code` or one `recoveryCode`. */
export const mfaVerifySchema = z
  .object({
    code: z.preprocess(blankToUndefined, totpCodeSchema.optional()),
    recoveryCode: z.preprocess(blankToUndefined, recoveryCodeSchema.optional()),
  })
  .refine((v) => (v.code === undefined) !== (v.recoveryCode === undefined), {
    message: 'Enter the 6-digit code or a recovery code',
    path: ['code'],
  });
export type MfaVerifyInput = z.input<typeof mfaVerifySchema>;

/** Regenerate recovery codes: confirm with a current authenticator code. */
export const recoveryCodesRegenerateSchema = z.object({ code: totpCodeSchema });
export type RecoveryCodesRegenerateInput = z.input<typeof recoveryCodesRegenerateSchema>;

export const acceptInviteSchema = z.object({
  token: actionTokenSchema,
  password: newPasswordSchema,
});
export type AcceptInviteInput = z.input<typeof acceptInviteSchema>;

export const forgotPasswordSchema = z.object({ email: emailSchema });
export type ForgotPasswordInput = z.input<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({
  token: actionTokenSchema,
  password: newPasswordSchema,
});
export type ResetPasswordInput = z.input<typeof resetPasswordSchema>;

const contactFields = {
  phone: z.preprocess(blankToUndefined, usPhoneSchema.optional()),
  email: z.preprocess(blankToUndefined, emailSchema.optional()),
};
const exactlyOneContact = (v: { phone?: string | undefined; email?: string | undefined }) =>
  (v.phone === undefined) !== (v.email === undefined);

/** Ask for a sign-in code. Exactly one of phone or email. */
export const portalRequestCodeSchema = z
  .object(contactFields)
  .refine(exactlyOneContact, { message: 'Enter your phone number or your email', path: ['phone'] });
export type PortalRequestCodeInput = z.input<typeof portalRequestCodeSchema>;

export const portalVerifyCodeSchema = z
  .object({ ...contactFields, code: otpCodeSchema })
  .refine(exactlyOneContact, { message: 'Enter your phone number or your email', path: ['phone'] });
export type PortalVerifyCodeInput = z.input<typeof portalVerifyCodeSchema>;

/**
 * New customer sign-up. At least one of phone or email; the code is sent to
 * the phone when given, otherwise to the email. `smsConsent` is the
 * text-message permission checkbox (recorded with time and source).
 */
export const portalRegisterSchema = z
  .object({
    name: z.string().trim().min(2, 'Enter your name').max(120),
    ...contactFields,
    language: languageSchema,
    smsConsent: z.boolean().default(false),
    /** Address, company or anything that helps the office find you. */
    signupDetails: z.preprocess(blankToUndefined, z.string().trim().max(500).optional()),
  })
  .refine((v) => v.phone !== undefined || v.email !== undefined, {
    message: 'Enter your phone number or your email',
    path: ['phone'],
  });
export type PortalRegisterInput = z.input<typeof portalRegisterSchema>;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export interface StaffWho {
  kind: 'staff';
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  language: Language;
  permissions: Permission[];
  mfa: {
    /** Owner and dispatcher must use two-step verification. */
    required: boolean;
    enabled: boolean;
    /** This session still has to complete two-step verification. */
    pending: boolean;
    recoveryCodesLeft: number;
  };
}

export interface PortalWho {
  kind: 'portal';
  id: string;
  name: string;
  status: PortalUserStatus;
  /** Null until the office approves the account and links it to a customer. */
  customerId: string | null;
  language: Language;
  phone: string | null;
  email: string | null;
}

export type Who = StaffWho | PortalWho;

/**
 * What the app should show next:
 * - done: signed in.
 * - mfa_setup: owner/dispatcher must set up the authenticator app (POST /auth/staff/mfa/setup).
 * - mfa_verify: enter the authenticator code (POST /auth/staff/mfa/verify).
 * - awaiting_approval: customer signed in but the office hasn't approved the account yet.
 * - account_closed: the customer proved they own the contact, but the office rejected the sign-up
 *   or disabled the account. No session is issued (POST /auth/portal/verify-code only); the app
 *   shows "We couldn't open your account, please call the office" with `who.status`.
 */
export type AuthNextStep = 'done' | 'mfa_setup' | 'mfa_verify' | 'awaiting_approval' | 'account_closed';

/** The next steps that come with a session (everything but `account_closed`). */
export type SessionNextStep = Exclude<AuthNextStep, 'account_closed'>;

export interface AuthSessionResponse {
  who: Who;
  next: SessionNextStep;
  /** Absolute expiry of this session (ISO). */
  expiresAt: string;
  /** Native apps only (X-Client-Platform: ios|android). Web gets an HttpOnly cookie instead. */
  token?: string;
}

/** POST /auth/portal/verify-code for a rejected or disabled account: the code was right, but there is no session. */
export interface AccountClosedResponse {
  who: PortalWho;
  next: 'account_closed';
}

export type PortalVerifyCodeResponse = AuthSessionResponse | AccountClosedResponse;

export interface MeResponse {
  who: Who;
  next: AuthNextStep;
}

export interface MfaSetupResponse {
  /** Base32 secret for manual entry. */
  secret: string;
  /** otpauth:// URI to render as a QR code. */
  otpauthUri: string;
  issuer: string;
  accountName: string;
}

export interface MfaEnableResponse extends AuthSessionResponse {
  /** Shown once. Each works one time if the phone is lost. */
  recoveryCodes: string[];
}

export interface RecoveryCodesResponse {
  recoveryCodes: string[];
}

/** Returned by endpoints that never reveal whether an account exists. */
export interface AcceptedResponse {
  ok: true;
}

/** request-code and register: `ok`, plus the code itself in the local demo only. */
export interface PortalCodeRequestedResponse extends AcceptedResponse {
  /**
   * Local demo (DEMO_SIGN_IN_WITHOUT_CODE, refused in production): the client app verifies
   * this code on its own, so customers sign in with the phone number alone.
   */
  demoCode?: string;
}

export interface AccountDeletedResponse {
  deleted: true;
  /** In the account's language. */
  message: string;
}
