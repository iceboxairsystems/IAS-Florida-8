import { useEffect, useReducer, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { ArrowLeft, Mail, MessageSquareText, Phone, RotateCw, ShieldX } from 'lucide-react';
import type {
  AuthSessionResponse,
  PortalCodeRequestedResponse,
  PortalVerifyCodeResponse,
} from '@ias/shared';
import { Button, Input, SegmentedControl, buttonClasses, useFormatters, useNow } from '@ias/ui';
import { useBusiness } from '../../api/business';
import { AuthCard, AuthLayout } from '../../components/AuthLayout';
import { CodeInput } from '../../components/CodeInput';
import { Rich } from '../../components/Rich';
import { ApiError, api } from '../../lib/api';
import { useSession } from '../../lib/auth';
import { COMPANY, telHref } from '../../lib/config';
import {
  clearCodeStep,
  contactLabel,
  formatCountdown,
  initialSignInState,
  loadCodeStep,
  parseContact,
  restoreCodeStep,
  returnPathFrom,
  saveCodeStep,
  secondsUntilResend,
  signInReducer,
  type ContactMethod,
  type ContactPayload,
  type RegisterFormDraft,
  type SendErrorKind,
  type SignInState,
  type VerifyErrorKind,
} from '../../lib/signin';
import { useAppT } from '../../i18n';
import { usePageTitle } from '../../lib/title';

/** Router state other screens pass to /sign-in. */
export interface SignInLocationState {
  /** Where to go after signing in (a deep link). */
  from?: string;
  /** Just registered: skip to the code step (the local demo hands the code over, see demoCode). */
  registered?: {
    contact: ContactPayload;
    method: ContactMethod;
    value: string;
    demoCode?: string;
    form?: RegisterFormDraft;
  };
}

function sendErrorKind(error: unknown): SendErrorKind {
  if (error instanceof ApiError) {
    if (error.status === 429) return 'rate_limited';
    if (error.status === 0) return 'network';
    if (error.status === 400) return 'invalid';
  }
  return 'other';
}

function verifyErrorKind(error: unknown): VerifyErrorKind {
  if (error instanceof ApiError) {
    if (error.status === 429) return 'rate_limited';
    if (error.status === 0) return 'network';
    if (error.status === 400 || error.status === 401) return 'wrong_code';
  }
  return 'other';
}

export function SignInScreen() {
  const t = useAppT();
  const navigate = useNavigate();
  const location = useLocation();
  const session = useSession();
  const routeState = (location.state ?? {}) as SignInLocationState;
  // Where to go after signing in: router state (in-app links) or ?from= (e.g. a scanned QR sticker's page).
  const returnTo = returnPathFrom(location);
  // Test version only (DEMO_SIGN_IN_WITHOUT_CODE): no code is sent, so the code screen never shows.
  const { signInWithoutCode } = useBusiness();
  const demoRegistered = routeState.registered?.demoCode;

  const [state, dispatch] = useReducer(signInReducer, routeState, (init): SignInState => {
    const base = initialSignInState();
    if (init.registered) {
      return signInReducer(base, {
        type: 'sent',
        contact: init.registered.contact,
        method: init.registered.method,
        value: init.registered.value,
        origin: 'register',
        at: Date.now(),
        ...(init.registered.form ? { registerForm: init.registered.form } : {}),
      });
    }
    // Back from reading the text in another app (or a reload) while the code is still valid: stay on the code step.
    const stored = loadCodeStep(Date.now());
    return stored ? restoreCodeStep(stored) : base;
  });

  // Keep the code step for this tab while the code lives; forget it as soon as the person leaves it.
  useEffect(() => {
    if (state.step === 'code') saveCodeStep(state);
    else clearCodeStep();
  }, [state]);

  usePageTitle(
    state.step === 'code'
      ? t('code.title')
      : state.step === 'closed'
        ? t('blocked.title')
        : t('signin.title'),
  );

  // After a successful code: store the session and go where the person was heading.
  const finish = async (response: AuthSessionResponse) => {
    await session.signedIn(response);
    if (response.next === 'awaiting_approval') navigate('/pending', { replace: true });
    else navigate(returnTo ?? '/', { replace: true });
  };

  const requestCode = async (contact: ContactPayload) =>
    api.post<PortalCodeRequestedResponse>('/auth/portal/request-code', contact);

  const verifyCode = async (contact: ContactPayload, code: string) => {
    dispatch({ type: 'verify' });
    try {
      // A session, or `account_closed` when the code was right but the office rejected the sign-up or
      // disabled the account (no session; the app says to call the office).
      const response = await api.post<PortalVerifyCodeResponse>('/auth/portal/verify-code', {
        ...contact,
        code,
      });
      if (response.next === 'account_closed') {
        dispatch({ type: 'closed' });
        return;
      }
      dispatch({ type: 'verified', next: response.next });
      await finish(response);
    } catch (error) {
      dispatch({
        type: 'verifyFailed',
        kind: verifyErrorKind(error),
        message: error instanceof Error ? error.message : '',
      });
    }
  };

  // Local demo: the API hands the code back, so the person signs in with the phone alone.
  const demoVerified = useRef(false);
  useEffect(() => {
    const registered = routeState.registered;
    if (!registered?.demoCode || demoVerified.current) return;
    demoVerified.current = true;
    void verifyCode(registered.contact, registered.demoCode);
    // Once, on arrival from the sign-up screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Test version only: the API handed the code back (the real API never does), so the person is signed
   * in from the contact step. The button reads "Signing in…" meanwhile; a failure is a message on the
   * same step and pressing the button again retries. The code screen never shows.
   */
  const demoSignIn = async (contact: ContactPayload, code: string) => {
    try {
      const response = await api.post<PortalVerifyCodeResponse>('/auth/portal/verify-code', {
        ...contact,
        code,
      });
      if (response.next === 'account_closed') {
        dispatch({ type: 'sent', contact, at: Date.now() });
        dispatch({ type: 'closed' });
        return;
      }
      await finish(response);
    } catch (error) {
      dispatch({
        type: 'sendFailed',
        kind: sendErrorKind(error),
        message: demoErrorMessage(error, t),
      });
    }
  };

  const onSubmitContact = async (event: FormEvent) => {
    event.preventDefault();
    if (state.step !== 'contact' || state.sending) return;
    const parsed = parseContact(state.method, state.value);
    dispatch({ type: 'submit' });
    if (!parsed.ok) return;
    try {
      const response = await requestCode(parsed.contact);
      if (response.demoCode) {
        await demoSignIn(parsed.contact, response.demoCode);
        return;
      }
      if (signInWithoutCode) {
        // Test version: no code goes anywhere, so a contact without an account is said right here.
        dispatch({ type: 'sendFailed', kind: 'other', message: t('signin.demoNoAccount') });
        return;
      }
      dispatch({ type: 'sent', contact: parsed.contact, at: Date.now() });
    } catch (error) {
      dispatch({
        type: 'sendFailed',
        kind: sendErrorKind(error),
        message: error instanceof Error ? error.message : '',
      });
    }
  };

  const verify = async (code: string) => {
    if (state.step !== 'code' || state.status !== 'idle' || code.length !== 6) return;
    await verifyCode(state.contact, code);
  };

  const resend = async () => {
    if (state.step !== 'code') return;
    dispatch({ type: 'resend' });
    try {
      const response = await requestCode(state.contact);
      dispatch({ type: 'resent', at: Date.now() });
      if (response.demoCode) await verifyCode(state.contact, response.demoCode);
    } catch (error) {
      dispatch({
        type: 'resendFailed',
        kind: sendErrorKind(error),
        message: error instanceof Error ? error.message : '',
      });
    }
  };

  return (
    <AuthLayout>
      <div className="flex flex-1 flex-col justify-center py-4 sm:py-8">
        {state.step === 'contact' ? (
          <ContactStep state={state} dispatch={dispatch} onSubmit={onSubmitContact} />
        ) : state.step === 'code' && demoRegistered ? (
          // Test version, straight from sign-up: signing in by itself, never a code to type.
          <DemoSigningIn
            error={state.error ? demoStepError(state.error, t) : null}
            onRetry={() => verifyCode(state.contact, demoRegistered)}
            onBack={() => {
              clearCodeStep();
              void navigate('/register', { state: { form: state.registerForm } });
            }}
          />
        ) : state.step === 'code' ? (
          <CodeStep
            state={state}
            onCode={(value) => dispatch({ type: 'code', value })}
            onVerify={verify}
            onResend={resend}
            onBack={
              state.origin === 'register'
                ? // A typo in the number: back to the sign-up form with everything still typed in.
                  () => {
                    clearCodeStep();
                    void navigate('/register', { state: { form: state.registerForm } });
                  }
                : () => dispatch({ type: 'back' })
            }
          />
        ) : state.step === 'closed' ? (
          <ClosedCard />
        ) : (
          <AuthCard>
            <p role="status" className="text-center text-muted">
              {signInWithoutCode || demoRegistered ? t('signin.demoSending') : t('code.verifying')}
            </p>
          </AuthCard>
        )}
        {state.step === 'contact' ? (
          <p className="mt-6 text-center text-sm text-muted">
            {t('signin.newHere')}{' '}
            <Link
              to="/register"
              className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline"
            >
              {t('signin.createAccount')}
            </Link>
          </p>
        ) : null}
      </div>
    </AuthLayout>
  );
}

function ContactStep({
  state,
  dispatch,
  onSubmit,
}: {
  state: Extract<SignInState, { step: 'contact' }>;
  dispatch: (event: Parameters<typeof signInReducer>[1]) => void;
  onSubmit: (event: FormEvent) => void;
}) {
  const t = useAppT();
  const navigate = useNavigate();
  // On a demo API the person is signed in as soon as the contact is accepted and nothing is sent.
  const { signInWithoutCode } = useBusiness();
  const inputRef = useRef<HTMLInputElement>(null);
  const phone = state.method === 'phone';

  useEffect(() => {
    if (state.error || state.sendError) inputRef.current?.focus();
  }, [state.error, state.sendError]);

  const fieldError = state.error
    ? state.error === 'empty'
      ? t(phone ? 'signin.error.empty.phone' : 'signin.error.empty.email')
      : t(`signin.error.${state.error}`)
    : state.sendError
      ? state.sendError.kind === 'rate_limited'
        ? t('signin.error.rate_limited')
        : state.sendError.message || t('common.error.body')
      : undefined;

  return (
    <AuthCard>
      <button
        type="button"
        onClick={() => navigate('/welcome')}
        className="-mt-1 -ml-2 mb-3 inline-flex h-11 items-center gap-1.5 rounded-pill pr-3 pl-2 text-sm font-semibold text-muted hover:text-fg"
      >
        <ArrowLeft aria-hidden className="size-4.5" />
        {t('signin.backToWelcome')}
      </button>
      <h1 className="font-display text-title font-normal text-fg">{t('signin.title')}</h1>
      <p className="mt-1.5 text-[0.9375rem] text-muted">
        {signInWithoutCode ? t('signin.demoSubtitle') : t('signin.subtitle')}
      </p>

      <form className="mt-6 flex flex-col gap-5" onSubmit={onSubmit} noValidate>
        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold text-fg">
            {signInWithoutCode ? t('signin.demoMethod') : t('signin.method')}
          </span>
          <SegmentedControl<ContactMethod>
            aria-label={signInWithoutCode ? t('signin.demoMethod') : t('signin.method')}
            fullWidth
            value={state.method}
            onChange={(method) => {
              dispatch({ type: 'method', method });
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
            options={
              signInWithoutCode
                ? [
                    { value: 'phone', label: t('signin.demoByPhone'), icon: Phone },
                    { value: 'email', label: t('signin.demoByEmail'), icon: Mail },
                  ]
                : [
                    { value: 'phone', label: t('signin.byPhone'), icon: MessageSquareText },
                    { value: 'email', label: t('signin.byEmail'), icon: Mail },
                  ]
            }
          />
        </div>

        <Input
          ref={inputRef}
          key={state.method}
          label={phone ? t('signin.phoneLabel') : t('signin.emailLabel')}
          type={phone ? 'tel' : 'email'}
          inputMode={phone ? 'tel' : 'email'}
          autoComplete={phone ? 'tel-national' : 'email'}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={phone ? t('signin.phonePlaceholder') : t('signin.emailPlaceholder')}
          value={state.value}
          onChange={(e) => dispatch({ type: 'input', value: e.target.value })}
          error={fieldError}
          autoFocus
          enterKeyHint="send"
        />

        <Button type="submit" size="lg" fullWidth loading={state.sending}>
          {signInWithoutCode
            ? state.sending
              ? t('signin.demoSending')
              : t('signin.demoSend')
            : state.sending
              ? t('signin.sending')
              : t('signin.send')}
        </Button>
      </form>
    </AuthCard>
  );
}

function CodeStep({
  state,
  onCode,
  onVerify,
  onResend,
  onBack,
}: {
  state: Extract<SignInState, { step: 'code' }>;
  onCode: (value: string) => void;
  onVerify: (code: string) => void;
  onResend: () => void;
  onBack: () => void;
}) {
  const t = useAppT();
  const f = useFormatters();
  const now = useNow(undefined, 1000);
  const [showHelp, setShowHelp] = useState(false);
  const wait = secondsUntilResend(state, now.getTime());
  const verifying = state.status === 'verifying';
  const locked = state.error?.kind === 'locked';
  const fromRegister = state.origin === 'register';
  const codeRef = useRef<HTMLInputElement>(null);
  const resendRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (state.error?.kind === 'wrong_code' || state.resent) codeRef.current?.focus();
  }, [state.error, state.resent]);
  // Only a new code can help now: put the person on that button as soon as it is available.
  useEffect(() => {
    if (locked && wait === 0) resendRef.current?.focus();
  }, [locked, wait]);

  const error = state.error
    ? state.error.kind === 'wrong_code'
      ? t('code.wrong')
      : state.error.kind === 'locked'
        ? t('code.locked')
        : state.error.kind === 'rate_limited'
          ? state.error.message || t('signin.error.rate_limited')
          : state.error.kind === 'network'
            ? t('common.error.offline')
            : state.error.message || t('common.error.body')
    : null;
  const phone = f.phone(COMPANY.phone);
  // Several codes in a row: the API quietly stops sending after a few per hour, so say what to do.
  const showCap = showHelp || state.resends >= 2;

  return (
    <AuthCard>
      <button
        type="button"
        onClick={onBack}
        disabled={verifying}
        className="-mt-1 -ml-2 mb-3 inline-flex h-11 items-center gap-1.5 rounded-pill pr-3 pl-2 text-sm font-semibold text-muted hover:text-fg disabled:opacity-50"
      >
        <ArrowLeft aria-hidden className="size-4.5" />
        {fromRegister ? t('code.backToSignUp') : t('code.changeContact')}
      </button>
      <h1 className="font-display text-title font-normal text-fg">{t('code.title')}</h1>
      <p className="mt-1.5 text-[0.9375rem] text-muted">
        <Rich
          text={t('code.sentTo')}
          values={{
            destination: (
              <strong className="font-semibold text-fg tabular-nums">
                {contactLabel(state.contact)}
              </strong>
            ),
          }}
        />{' '}
        {t('code.expires')}
      </p>
      {state.origin === 'register' ? (
        <p className="mt-2 text-sm text-muted">{t('code.registerNote')}</p>
      ) : null}

      <form
        className="mt-6 flex flex-col gap-5"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          onVerify(state.code);
        }}
      >
        <CodeInput
          ref={codeRef}
          label={t('code.label')}
          value={state.code}
          onChange={onCode}
          onComplete={onVerify}
          error={error}
          disabled={verifying || locked}
          autoFocus
        />

        {state.resent ? (
          <p role="status" className="-mt-2 text-sm font-medium text-success">
            {t('code.resent')}
          </p>
        ) : null}

        <Button
          type="submit"
          size="lg"
          fullWidth
          loading={verifying}
          disabled={state.code.length !== 6 || locked}
        >
          {verifying ? t('code.verifying') : t('code.verify')}
        </Button>
      </form>

      <div className="mt-5 flex flex-col items-center gap-1 border-t border-border pt-4 text-center">
        {wait > 0 ? (
          <p
            className="flex min-h-11 items-center text-sm text-subtle tabular-nums"
            aria-live="off"
          >
            {t('code.resendIn', { time: formatCountdown(wait) })}
          </p>
        ) : (
          <Button
            ref={resendRef}
            variant="ghost"
            onClick={onResend}
            loading={state.status === 'resending'}
            iconLeft={<RotateCw aria-hidden />}
          >
            {state.status === 'resending' ? t('code.resending') : t('code.resend')}
          </Button>
        )}
        <button
          type="button"
          onClick={() => setShowHelp((v) => !v)}
          aria-expanded={showHelp}
          className="min-h-11 text-sm font-semibold text-primary hover:underline"
        >
          {t('code.notArriving')}
        </button>
        {showHelp ? (
          fromRegister ? (
            <p className="max-w-sm text-sm text-muted">{t('code.notArrivingRegister')}</p>
          ) : (
            <p className="max-w-sm text-sm text-muted">
              {t('code.notArrivingBody')}{' '}
              <Link to="/register" className="font-semibold text-primary hover:underline">
                {t('signin.createAccount')}
              </Link>
            </p>
          )
        ) : null}
        {showCap ? <p className="max-w-sm text-sm text-muted">{t('code.cap', { phone })}</p> : null}
      </div>
    </AuthCard>
  );
}

type AppT = ReturnType<typeof useAppT>;

/** Test version: what went wrong while signing in by itself, in words the person can act on. */
function demoErrorMessage(error: unknown, t: AppT): string {
  if (error instanceof ApiError && error.status === 0) return t('common.error.offline');
  if (error instanceof ApiError && error.status === 429)
    return error.message || t('signin.error.rate_limited');
  return t('signin.demoFailed');
}

/** Same for an error the code step recorded (the sign-up path of the test version). */
function demoStepError(
  error: { kind: VerifyErrorKind | 'locked'; message: string },
  t: AppT,
): string {
  if (error.kind === 'network') return t('common.error.offline');
  if (error.kind === 'rate_limited') return error.message || t('signin.error.rate_limited');
  return t('signin.demoFailed');
}

/**
 * Test version, arriving from sign-up: "Signing in…" while the app signs the person in by itself; if
 * that fails, the reason and a way to try again or go back to the form. Never a code to type.
 */
function DemoSigningIn({
  error,
  onRetry,
  onBack,
}: {
  error: string | null;
  onRetry: () => Promise<void>;
  onBack: () => void;
}) {
  const t = useAppT();
  const [retrying, setRetrying] = useState(false);
  const failed = Boolean(error) && !retrying;
  return (
    <AuthCard>
      <button
        type="button"
        onClick={onBack}
        disabled={!failed}
        className="-mt-1 -ml-2 mb-3 inline-flex h-11 items-center gap-1.5 rounded-pill pr-3 pl-2 text-sm font-semibold text-muted hover:text-fg disabled:opacity-50"
      >
        <ArrowLeft aria-hidden className="size-4.5" />
        {t('code.backToSignUp')}
      </button>
      <h1 className="font-display text-title font-normal text-fg">{t('signin.title')}</h1>
      {failed ? (
        <>
          <p
            role="alert"
            className="mt-4 rounded-md border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm text-danger"
          >
            {error}
          </p>
          <Button
            size="lg"
            fullWidth
            className="mt-5"
            iconLeft={<RotateCw aria-hidden />}
            onClick={() => {
              setRetrying(true);
              void onRetry().finally(() => setRetrying(false));
            }}
          >
            {t('signin.demoRetry')}
          </Button>
        </>
      ) : (
        <>
          <p role="status" className="mt-1.5 text-[0.9375rem] text-muted">
            {t('signin.demoSubtitle')}
          </p>
          <Button size="lg" fullWidth className="mt-5" loading disabled>
            {t('signin.demoSending')}
          </Button>
        </>
      )}
    </AuthCard>
  );
}

/** The code was right, but the office closed this account: nothing to sign in to, call us. */
function ClosedCard() {
  const t = useAppT();
  const f = useFormatters();
  const navigate = useNavigate();
  return (
    <AuthCard className="text-center">
      <span
        aria-hidden
        className="mx-auto mb-5 grid size-20 place-items-center rounded-full border border-danger/30 bg-danger/10 text-danger"
      >
        <ShieldX className="size-9" strokeWidth={1.6} />
      </span>
      <h1 className="font-display text-title font-normal text-fg">{t('blocked.title')}</h1>
      <p className="mx-auto mt-2 max-w-sm text-[0.9375rem] text-muted">{t('blocked.body')}</p>
      <a
        href={telHref()}
        className={buttonClasses({ size: 'lg', fullWidth: true, className: 'mt-6 tabular-nums' })}
      >
        <Phone aria-hidden />
        {t('pending.callOffice')} · {f.phone(COMPANY.phone)}
      </a>
      <Button variant="ghost" fullWidth className="mt-3" onClick={() => void navigate('/welcome')}>
        {t('signin.backToWelcome')}
      </Button>
    </AuthCard>
  );
}
