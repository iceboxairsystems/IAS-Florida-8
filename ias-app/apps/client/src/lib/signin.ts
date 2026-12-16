/**
 * Sign-in with a one-time code, as a pure state machine (easy to test).
 *
 *   contact ──submit──▶ (sending) ──sent──▶ code ──6 digits──▶ (verifying) ──verified──▶ done
 *      ▲                    │                 │  ▲                  │
 *      └──────back──────────┴─sendFailed      │  └──verifyFailed────┘
 *                                             └──resend──▶ (resending) ──resent
 *
 * The screens run the API calls and dispatch the results. Nothing here says
 * whether an account exists: the API answers every code request the same way.
 */
import { normalizeEmail, normalizeUsPhone, OTP_CODE_LENGTH, OTP_TTL_MINUTES, type AuthNextStep } from '@ias/shared';

export type ContactMethod = 'phone' | 'email';

/** What the API receives: exactly one of phone (E.164) or email. */
export type ContactPayload = { phone: string; email?: undefined } | { email: string; phone?: undefined };

export type ContactError = 'empty' | 'phone_invalid' | 'email_invalid';

/** Seconds before "Send a new code" is offered again. */
export const RESEND_AFTER_SECONDS = 30;
/** Wrong guesses the API allows per code (apps/api/src/modules/auth/limits.ts); after that only a new code works. */
export const OTP_MAX_ATTEMPTS = 5;
/** How long the code step is worth coming back to after a reload: the code's own lifetime. */
export const CODE_STEP_TTL_MS = OTP_TTL_MINUTES * 60_000;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Validates what the person typed and returns the API payload. */
export function parseContact(
  method: ContactMethod,
  raw: string,
): { ok: true; contact: ContactPayload } | { ok: false; error: ContactError } {
  const value = raw.trim();
  if (!value) return { ok: false, error: 'empty' };
  if (method === 'phone') {
    const phone = normalizeUsPhone(value);
    return phone ? { ok: true, contact: { phone } } : { ok: false, error: 'phone_invalid' };
  }
  const email = normalizeEmail(value);
  return EMAIL_RE.test(email) && email.length <= 254
    ? { ok: true, contact: { email } }
    : { ok: false, error: 'email_invalid' };
}

/** Keeps only digits, at most 6 ("123 456", "Your code: 123456" and pasted text all work). */
export function sanitizeCode(input: string): string {
  return input.replace(/\D/g, '').slice(0, OTP_CODE_LENGTH);
}

/** Pulls a 6-digit code out of a pasted message ("IAS Florida: your code is 482913"). */
export function extractCode(text: string): string | null {
  const exact = /(?:^|\D)(\d{6})(?:\D|$)/.exec(text);
  if (exact?.[1]) return exact[1];
  const digits = text.replace(/\D/g, '');
  return digits.length === OTP_CODE_LENGTH ? digits : null;
}

/** Formats a phone as you type: "3055550110" → "(305) 555-0110". */
export function formatPhoneInput(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  digits = digits.slice(0, 10);
  if (digits.length <= 3) return digits.length ? `(${digits}` : '';
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

/** Why a code could not be checked. `locked`: too many wrong guesses, only a new code works now. */
export type VerifyErrorKind = 'wrong_code' | 'locked' | 'rate_limited' | 'network' | 'other';
export type SendErrorKind = 'rate_limited' | 'network' | 'invalid' | 'other';

/** What the person typed on the sign-up form, kept so "Back to sign-up" doesn't start over. */
export interface RegisterFormDraft {
  name: string;
  phone: string;
  email: string;
  details: string;
  smsConsent: boolean;
  terms: boolean;
}

export type SignInState =
  | {
      step: 'contact';
      method: ContactMethod;
      value: string;
      error: ContactError | null;
      sendError: { kind: SendErrorKind; message: string } | null;
      sending: boolean;
    }
  | {
      step: 'code';
      method: ContactMethod;
      /** What was typed, so "Back" keeps it. */
      value: string;
      contact: ContactPayload;
      /** Where the person came from: the sign-in form or the sign-up form. */
      origin: 'sign_in' | 'register';
      code: string;
      status: 'idle' | 'verifying' | 'resending';
      error: { kind: VerifyErrorKind; message: string } | null;
      /** Epoch ms when the last code was sent. */
      sentAt: number;
      resends: number;
      /** Shown briefly after a new code is sent. */
      resent: boolean;
      /** Wrong guesses since the last code. */
      failures: number;
      /** The sign-up form behind this code, when the person came from it. */
      registerForm?: RegisterFormDraft;
    }
  | { step: 'done'; next: AuthNextStep; contact: ContactPayload }
  /** The code was right, but the office closed this account: no session, call the office. */
  | { step: 'closed'; contact: ContactPayload };

export type SignInEvent =
  | { type: 'method'; method: ContactMethod }
  | { type: 'input'; value: string }
  | { type: 'submit' }
  | {
      type: 'sent';
      contact: ContactPayload;
      at: number;
      origin?: 'sign_in' | 'register';
      method?: ContactMethod;
      value?: string;
      resends?: number;
      registerForm?: RegisterFormDraft;
    }
  | { type: 'sendFailed'; kind: SendErrorKind; message: string }
  | { type: 'code'; value: string }
  | { type: 'verify' }
  | { type: 'verified'; next: AuthNextStep }
  | { type: 'closed' }
  | { type: 'verifyFailed'; kind: VerifyErrorKind; message: string }
  | { type: 'resend' }
  | { type: 'resent'; at: number }
  | { type: 'resendFailed'; kind: SendErrorKind; message: string }
  | { type: 'back' };

export function initialSignInState(method: ContactMethod = 'phone', value = ''): SignInState {
  return { step: 'contact', method, value, error: null, sendError: null, sending: false };
}

/** The contact as it should be displayed to the person ("(305) 555-0110" or the email). */
export function contactLabel(contact: ContactPayload): string {
  if (contact.phone) return formatPhoneInput(contact.phone.replace(/^\+1/, ''));
  return contact.email ?? '';
}

export function signInReducer(state: SignInState, event: SignInEvent): SignInState {
  switch (state.step) {
    case 'contact':
      switch (event.type) {
        case 'method':
          return event.method === state.method
            ? state
            : { ...state, method: event.method, value: '', error: null, sendError: null };
        case 'input':
          return {
            ...state,
            value: state.method === 'phone' ? formatPhoneInput(event.value) : event.value,
            error: null,
            sendError: null,
          };
        case 'submit': {
          if (state.sending) return state;
          const parsed = parseContact(state.method, state.value);
          return parsed.ok
            ? { ...state, error: null, sendError: null, sending: true }
            : { ...state, error: parsed.error, sending: false };
        }
        case 'sendFailed':
          return { ...state, sending: false, sendError: { kind: event.kind, message: event.message } };
        case 'sent':
          return {
            step: 'code',
            method: event.method ?? state.method,
            value: event.value ?? state.value,
            contact: event.contact,
            origin: event.origin ?? 'sign_in',
            code: '',
            status: 'idle',
            error: null,
            sentAt: event.at,
            resends: event.resends ?? 0,
            resent: false,
            failures: 0,
            ...(event.registerForm ? { registerForm: event.registerForm } : {}),
          };
        default:
          return state;
      }

    case 'code':
      switch (event.type) {
        case 'code': {
          if (state.status === 'verifying' || state.error?.kind === 'locked') return state;
          const code = sanitizeCode(event.value);
          return { ...state, code, error: code.length ? null : state.error, resent: false };
        }
        case 'verify':
          if (state.status !== 'idle' || state.code.length !== 6 || state.error?.kind === 'locked') return state;
          return { ...state, status: 'verifying', error: null };
        case 'verified':
          return { step: 'done', next: event.next, contact: state.contact };
        case 'closed':
          return { step: 'closed', contact: state.contact };
        case 'verifyFailed': {
          const wrong = event.kind === 'wrong_code';
          const failures = wrong ? state.failures + 1 : state.failures;
          // The API stops accepting this code after OTP_MAX_ATTEMPTS: say so instead of letting them keep trying.
          const kind = wrong && failures >= OTP_MAX_ATTEMPTS ? 'locked' : event.kind;
          return {
            ...state,
            status: 'idle',
            failures,
            // A wrong code is cleared so the person can type the right one straight away.
            code: wrong ? '' : state.code,
            error: { kind, message: event.message },
          };
        }
        case 'resend':
          return state.status === 'idle' ? { ...state, status: 'resending', error: null, resent: false } : state;
        case 'resent':
          return { ...state, status: 'idle', code: '', sentAt: event.at, resends: state.resends + 1, resent: true, failures: 0 };
        case 'resendFailed':
          return { ...state, status: 'idle', error: { kind: event.kind === 'rate_limited' ? 'rate_limited' : 'other', message: event.message } };
        case 'back':
          if (state.status === 'verifying') return state;
          return {
            step: 'contact',
            method: state.method,
            value: state.value,
            error: null,
            sendError: null,
            sending: false,
          };
        default:
          return state;
      }

    case 'done':
    case 'closed':
      return state;
  }
}

/** Seconds left before a new code can be requested (0 = now). */
export function secondsUntilResend(state: SignInState, now: number): number {
  if (state.step !== 'code') return 0;
  // A clock read just before the code was sent must not show 0:31.
  const elapsed = Math.max(0, Math.floor((now - state.sentAt) / 1000));
  return Math.max(0, RESEND_AFTER_SECONDS - elapsed);
}

// ---------------------------------------------------------------------------
// Keeping the code step across a reload
// ---------------------------------------------------------------------------

/**
 * The code step is kept in sessionStorage (this tab only) while the code is
 * valid, so reading the text in another app, or a reload, doesn't throw the
 * person back to an empty phone field and void the code they have in hand.
 */
export const CODE_STEP_STORAGE_KEY = 'ias.client.signin';

export interface StoredCodeStep {
  method: ContactMethod;
  value: string;
  contact: ContactPayload;
  origin: 'sign_in' | 'register';
  sentAt: number;
  resends: number;
  registerForm?: RegisterFormDraft;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function tabStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveCodeStep(state: SignInState, storage: StorageLike | null = tabStorage()): void {
  if (state.step !== 'code' || !storage) return;
  const stored: StoredCodeStep = {
    method: state.method,
    value: state.value,
    contact: state.contact,
    origin: state.origin,
    sentAt: state.sentAt,
    resends: state.resends,
    ...(state.registerForm ? { registerForm: state.registerForm } : {}),
  };
  try {
    storage.setItem(CODE_STEP_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    /* storage full or blocked: the step just won't survive a reload */
  }
}

export function clearCodeStep(storage: StorageLike | null = tabStorage()): void {
  try {
    storage?.removeItem(CODE_STEP_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/** The saved code step, if it is still inside the code's lifetime and well formed. */
export function loadCodeStep(now: number, storage: StorageLike | null = tabStorage()): StoredCodeStep | null {
  try {
    const raw = storage?.getItem(CODE_STEP_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<StoredCodeStep> | null;
    if (!data || typeof data !== 'object') return null;
    const contact = data.contact;
    const contactOk =
      !!contact && typeof contact === 'object' && ((typeof contact.phone === 'string') !== (typeof contact.email === 'string'));
    const sentAt = data.sentAt;
    const fresh = typeof sentAt === 'number' && now - sentAt >= 0 && now - sentAt < CODE_STEP_TTL_MS;
    if (!contactOk || !fresh || (data.method !== 'phone' && data.method !== 'email')) return null;
    return {
      method: data.method,
      value: typeof data.value === 'string' ? data.value : '',
      contact: contact as ContactPayload,
      origin: data.origin === 'register' ? 'register' : 'sign_in',
      sentAt,
      resends: typeof data.resends === 'number' ? data.resends : 0,
      ...(data.registerForm && typeof data.registerForm === 'object' ? { registerForm: data.registerForm as RegisterFormDraft } : {}),
    };
  } catch {
    return null;
  }
}

/** The code step rebuilt from what was saved. */
export function restoreCodeStep(stored: StoredCodeStep): SignInState {
  return signInReducer(initialSignInState(stored.method, stored.value), {
    type: 'sent',
    contact: stored.contact,
    at: stored.sentAt,
    origin: stored.origin,
    method: stored.method,
    value: stored.value,
    resends: stored.resends,
    ...(stored.registerForm ? { registerForm: stored.registerForm } : {}),
  });
}

/** "0:09" */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * A place inside the app to go after signing in ("/q/ABCD…", "/invoices/…"),
 * or null. Only same-app paths: never "//host" or a full URL.
 */
export function safeReturnPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512) return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  return value;
}

/**
 * Where to go once signed in, from the sign-in page's location: router state
 * (in-app links) or ?from= (e.g. a scanned QR sticker's page). Null = home.
 */
export function returnPathFrom(location: { state?: unknown; search: string }): string | null {
  const state = location.state as { from?: unknown } | null | undefined;
  return safeReturnPath(state?.from) ?? safeReturnPath(new URLSearchParams(location.search).get('from'));
}
