import { describe, expect, it } from 'vitest';
import {
  RESEND_AFTER_SECONDS,
  contactLabel,
  extractCode,
  formatCountdown,
  formatPhoneInput,
  initialSignInState,
  parseContact,
  returnPathFrom,
  safeReturnPath,
  sanitizeCode,
  secondsUntilResend,
  signInReducer,
  type SignInState,
} from './signin';

describe('contact parsing', () => {
  it('normalizes US phones to E.164', () => {
    expect(parseContact('phone', '(305) 555-0110')).toEqual({ ok: true, contact: { phone: '+13055550110' } });
    expect(parseContact('phone', '1-786-372-7744')).toEqual({ ok: true, contact: { phone: '+17863727744' } });
  });
  it('rejects empty and invalid values with a reason', () => {
    expect(parseContact('phone', '   ')).toEqual({ ok: false, error: 'empty' });
    expect(parseContact('phone', '555-0110')).toEqual({ ok: false, error: 'phone_invalid' });
    expect(parseContact('email', 'maria@')).toEqual({ ok: false, error: 'email_invalid' });
  });
  it('lower-cases emails', () => {
    expect(parseContact('email', ' Maria.Rodriguez@Example.com ')).toEqual({ ok: true, contact: { email: 'maria.rodriguez@example.com' } });
  });
  it('formats phones as you type and labels contacts', () => {
    expect(formatPhoneInput('305')).toBe('(305');
    expect(formatPhoneInput('3055550')).toBe('(305) 555-0');
    expect(formatPhoneInput('13055550110')).toBe('(305) 555-0110');
    expect(formatPhoneInput('305555011099')).toBe('(305) 555-0110');
    expect(contactLabel({ phone: '+13055550110' })).toBe('(305) 555-0110');
    expect(contactLabel({ email: 'a@b.co' })).toBe('a@b.co');
  });
});

describe('code entry', () => {
  it('keeps at most six digits', () => {
    expect(sanitizeCode('12 34-56')).toBe('123456');
    expect(sanitizeCode('1234567890')).toBe('123456');
    expect(sanitizeCode('abc')).toBe('');
  });
  it('finds the code inside a pasted text message', () => {
    expect(extractCode('482913 is your code to sign in to IAS Florida.')).toBe('482913');
    expect(extractCode('Tu código: 482 913')).toBe('482913');
    expect(extractCode('Call (786) 372-7744')).toBeNull();
  });
});

describe('sign-in state machine', () => {
  const at = 1_000_000;
  const typed = (value: string) => signInReducer(initialSignInState('phone'), { type: 'input', value });

  it('validates before sending and keeps the value', () => {
    const bad = signInReducer(typed('555'), { type: 'submit' });
    expect(bad).toMatchObject({ step: 'contact', error: 'phone_invalid', sending: false });
    const good = signInReducer(typed('3055550110'), { type: 'submit' });
    expect(good).toMatchObject({ step: 'contact', value: '(305) 555-0110', sending: true, error: null });
  });

  it('clears the value when switching between phone and email', () => {
    const switched = signInReducer(typed('305'), { type: 'method', method: 'email' });
    expect(switched).toMatchObject({ method: 'email', value: '' });
  });

  it('moves to the code step after the code is sent, and back keeps the typed contact', () => {
    const sending = signInReducer(typed('3055550110'), { type: 'submit' });
    const code = signInReducer(sending, { type: 'sent', contact: { phone: '+13055550110' }, at });
    expect(code).toMatchObject({ step: 'code', code: '', status: 'idle', sentAt: at, origin: 'sign_in' });
    const back = signInReducer(code, { type: 'back' });
    expect(back).toMatchObject({ step: 'contact', value: '(305) 555-0110', sending: false });
  });

  it('shows a send error and allows trying again', () => {
    const sending = signInReducer(typed('3055550110'), { type: 'submit' });
    const failed = signInReducer(sending, { type: 'sendFailed', kind: 'rate_limited', message: 'Too many' });
    expect(failed).toMatchObject({ sending: false, sendError: { kind: 'rate_limited' } });
    expect(signInReducer(failed, { type: 'input', value: '3055550111' })).toMatchObject({ sendError: null });
  });

  function codeStep(): SignInState {
    return signInReducer(initialSignInState(), { type: 'sent', contact: { email: 'a@b.co' }, at, method: 'email', value: 'a@b.co' });
  }

  it('only verifies a complete code, once', () => {
    let s = signInReducer(codeStep(), { type: 'code', value: '12345' });
    expect(signInReducer(s, { type: 'verify' })).toBe(s);
    s = signInReducer(s, { type: 'code', value: '123456' });
    s = signInReducer(s, { type: 'verify' });
    expect(s).toMatchObject({ status: 'verifying' });
    // Typing while checking is ignored; a second verify is a no-op.
    expect(signInReducer(s, { type: 'code', value: '999999' })).toBe(s);
    expect(signInReducer(s, { type: 'verify' })).toBe(s);
    expect(signInReducer(s, { type: 'back' })).toBe(s);
  });

  it('clears a wrong code so the next one can be typed', () => {
    let s = signInReducer(codeStep(), { type: 'code', value: '123456' });
    s = signInReducer(s, { type: 'verify' });
    s = signInReducer(s, { type: 'verifyFailed', kind: 'wrong_code', message: 'Wrong' });
    expect(s).toMatchObject({ status: 'idle', code: '', error: { kind: 'wrong_code' } });
    // A network error keeps the typed code to retry.
    let n = signInReducer(codeStep(), { type: 'code', value: '123456' });
    n = signInReducer(signInReducer(n, { type: 'verify' }), { type: 'verifyFailed', kind: 'network', message: '' });
    expect(n).toMatchObject({ code: '123456' });
  });

  it('finishes with the next step from the API', () => {
    let s = signInReducer(codeStep(), { type: 'code', value: '123456' });
    s = signInReducer(signInReducer(s, { type: 'verify' }), { type: 'verified', next: 'awaiting_approval' });
    expect(s).toEqual({ step: 'done', next: 'awaiting_approval', contact: { email: 'a@b.co' } });
  });

  it('counts down before a new code, then resends', () => {
    const s = codeStep();
    expect(secondsUntilResend(s, at)).toBe(RESEND_AFTER_SECONDS);
    expect(secondsUntilResend(s, at + 12_400)).toBe(RESEND_AFTER_SECONDS - 12);
    expect(secondsUntilResend(s, at + 60_000)).toBe(0);
    const resending = signInReducer(s, { type: 'resend' });
    expect(resending).toMatchObject({ status: 'resending' });
    const resent = signInReducer(resending, { type: 'resent', at: at + 61_000 });
    expect(resent).toMatchObject({ status: 'idle', resends: 1, resent: true, sentAt: at + 61_000 });
    expect(formatCountdown(9)).toBe('0:09');
    expect(formatCountdown(75)).toBe('1:15');
  });

  it('starts at the code step after registering', () => {
    const s = signInReducer(initialSignInState(), { type: 'sent', contact: { phone: '+13055550177' }, at, origin: 'register' });
    expect(s).toMatchObject({ step: 'code', origin: 'register' });
  });
});

describe('return path after signing in', () => {
  it('keeps paths inside the app, like a scanned sticker', () => {
    expect(safeReturnPath('/q/ABCDEFGHJKMN')).toBe('/q/ABCDEFGHJKMN');
    expect(safeReturnPath('/invoices/123?pay=1')).toBe('/invoices/123?pay=1');
  });
  it('refuses anything that could leave the app', () => {
    for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'q/ABC', '', null, undefined, 42, `/${'x'.repeat(600)}`]) {
      expect(safeReturnPath(bad)).toBeNull();
    }
  });
});

describe('return path from the sign-in location', () => {
  it('prefers router state, then ?from=', () => {
    expect(returnPathFrom({ state: { from: '/invoices/1' }, search: '?from=%2Fq%2FABCDEFGHJKMN' })).toBe('/invoices/1');
    expect(returnPathFrom({ state: null, search: '?from=%2Fq%2FABCDEFGHJKMN' })).toBe('/q/ABCDEFGHJKMN');
    expect(returnPathFrom({ state: { from: '//evil.example' }, search: '?from=https%3A%2F%2Fevil.example' })).toBeNull();
    expect(returnPathFrom({ search: '' })).toBeNull();
  });
});
