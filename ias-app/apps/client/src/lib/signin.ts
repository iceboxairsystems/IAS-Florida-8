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
import { normalizeEmail, normalizeUsPhone, OTP_CODE_LENGTH, type AuthNextStep } from '@ias/shared';

export type ContactMethod = 'phone' | 'email';

/** What the API receives: exactly one of phone (E.164) or email. */
export type ContactPayload = { phone: string; email?: undefined } | { email: string; phone?: undefined };

export type ContactError = 'empty' | 'phone_invalid' | 'email_invalid';

/** Seconds before "Send a new code" is offered again. */
export const RESEND_AFTER_SECONDS = 30;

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

/** Why a code could not be checked. */
export type VerifyErrorKind = 'wrong_code' | 'rate_limited' | 'network' | 'other';
export type SendErrorKind = 'rate_limited' | 'network' | 'invalid' | 'other';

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
    }
  | { step: 'done'; next: AuthNextStep; contact: ContactPayload };

export type SignInEvent =
  | { type: 'method'; method: ContactMethod }
  | { type: 'input'; value: string }
  | { type: 'submit' }
  | { type: 'sent'; contact: ContactPayload; at: number; origin?: 'sign_in' | 'register'; method?: ContactMethod; value?: string }
  | { type: 'sendFailed'; kind: SendErrorKind; message: string }
  | { type: 'code'; value: string }
  | { type: 'verify' }
  | { type: 'verified'; next: AuthNextStep }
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
            resends: 0,
            resent: false,
          };
        default:
          return state;
      }

    case 'code':
      switch (event.type) {
        case 'code': {
          if (state.status === 'verifying') return state;
          const code = sanitizeCode(event.value);
          return { ...state, code, error: code.length ? null : state.error, resent: false };
        }
        case 'verify':
          if (state.status !== 'idle' || state.code.length !== 6) return state;
          return { ...state, status: 'verifying', error: null };
        case 'verified':
          return { step: 'done', next: event.next, contact: state.contact };
        case 'verifyFailed':
          return {
            ...state,
            status: 'idle',
            // A wrong code is cleared so the person can type the right one straight away.
            code: event.kind === 'wrong_code' ? '' : state.code,
            error: { kind: event.kind, message: event.message },
          };
        case 'resend':
          return state.status === 'idle' ? { ...state, status: 'resending', error: null, resent: false } : state;
        case 'resent':
          return { ...state, status: 'idle', code: '', sentAt: event.at, resends: state.resends + 1, resent: true };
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
      return state;
  }
}

/** Seconds left before a new code can be requested (0 = now). */
export function secondsUntilResend(state: SignInState, now: number): number {
  if (state.step !== 'code') return 0;
  const elapsed = Math.floor((now - state.sentAt) / 1000);
  return Math.max(0, RESEND_AFTER_SECONDS - elapsed);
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
