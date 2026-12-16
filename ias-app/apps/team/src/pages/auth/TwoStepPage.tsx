import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, ExternalLink, KeyRound, ShieldCheck, Smartphone } from 'lucide-react';
import { Button, Checkbox, Input, QrCode, Skeleton } from '@ias/ui';
import {
  mfaVerifySchema,
  totpCodeSchema,
  type AuthSessionResponse,
  type MfaEnableResponse,
  type MfaSetupResponse,
} from '@ias/shared';
import { AuthIcon, AuthLayout, Splash } from '../../components/AuthLayout';
import { RecoveryCodesList } from '../../components/RecoveryCodes';
import { useAuth } from '../../auth/AuthProvider';
import { formatSecret, rememberSignInNotice, safeRedirect } from '../../auth/logic';
import { ApiError, api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { usePageTitle } from '../../lib/title';
import { useAppT } from '../../i18n';

/** /two-step: set up the authenticator (first sign-in) or enter its code. */
export function TwoStepPage() {
  const t = useAppT();
  const { phase, who } = useAuth();
  const [enabled, setEnabled] = useState<MfaEnableResponse | null>(null);
  usePageTitle(t('team.twoStep'));

  if (enabled && who) return <RecoveryStep response={enabled} account={who.email} />;
  if (phase === 'loading') return <Splash label={t('auth.loadingSession')} />;
  if (phase === 'mfa_setup') return <EnrollStep onEnabled={setEnabled} />;
  if (phase === 'mfa_verify') return <VerifyStep />;
  if (phase === 'signed_in' && who) return <Navigate to={safeRedirect(null, who.role)} replace />;
  return <Navigate to="/sign-in" replace />;
}

function useFinish() {
  const { applySession } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  return async (response: AuthSessionResponse) => {
    const next = await applySession(response);
    if (next.phase === 'signed_in' && next.who) navigate(safeRedirect(params.get('from'), next.who.role), { replace: true });
  };
}

/** Big, phone-friendly 6-digit field (autofills from SMS/password managers). */
function CodeInput({
  value,
  onChange,
  error,
  label,
  autoFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
  label: string;
  autoFocus?: boolean;
}) {
  return (
    <Input
      label={label}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/[^\d\s]/g, '').slice(0, 7))}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9 ]*"
      placeholder="123 456"
      error={error}
      autoFocus={autoFocus}
      className="text-center font-mono text-2xl! tracking-[0.4em] tabular-nums"
    />
  );
}

function SignOutLink() {
  const t = useAppT();
  const { signOut } = useAuth();
  return (
    <div className="mt-6 text-center">
      <button type="button" onClick={() => void signOut()} className="text-sm font-semibold text-primary hover:underline">
        {t('auth.notYou')}
      </button>
    </div>
  );
}

function FormAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-md border border-danger/25 bg-danger/10 px-3.5 py-3 text-sm text-danger">
      <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
      {message}
    </div>
  );
}

function EnrollStep({ onEnabled }: { onEnabled: (response: MfaEnableResponse) => void }) {
  const t = useAppT();
  const { who, refresh } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // POST creates a pending secret: cache it so re-renders (and StrictMode) don't make a new one.
  const setup = useQuery({
    queryKey: ['mfa-setup', who?.id],
    queryFn: () => api.post<MfaSetupResponse>('/auth/staff/mfa/setup', {}),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    // Already set up (e.g. on another device): ask for the code instead.
    if (setup.error instanceof ApiError && setup.error.status === 409) void refresh();
  }, [setup.error, refresh]);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    const parsed = totpCodeSchema.safeParse(code);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message);
      return;
    }
    setError(undefined);
    setFormError(null);
    setBusy(true);
    try {
      onEnabled(await api.post<MfaEnableResponse>('/auth/staff/mfa/enable', { code: parsed.data }));
    } catch (err) {
      setFormError(errorMessage(err, t('common.errorRetry')));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const steps = [
    { n: 1, title: t('auth.enrollStep1'), body: t('auth.enrollStep1Body') },
    { n: 2, title: t('auth.enrollStep2'), body: t('auth.enrollStep2Body') },
    { n: 3, title: t('auth.enrollStep3'), body: t('auth.enrollStep3Body') },
  ];

  return (
    <AuthLayout
      wide
      title={t('auth.enrollTitle')}
      subtitle={t('auth.enrollSubtitle')}
      icon={
        <AuthIcon>
          <ShieldCheck aria-hidden />
        </AuthIcon>
      }
    >
      <ol className="grid gap-6">
        <li className="flex gap-3.5">
          <StepNumber n={1} />
          <div>
            <div className="font-semibold">{steps[0]!.title}</div>
            <p className="text-sm text-muted">{steps[0]!.body}</p>
          </div>
        </li>
        <li className="flex gap-3.5">
          <StepNumber n={2} />
          <div className="min-w-0 flex-1">
            <div className="font-semibold">{steps[1]!.title}</div>
            <p className="text-sm text-muted">{steps[1]!.body}</p>
            <div className="mt-4 flex flex-col items-center gap-4 sm:flex-row sm:items-start">
              {setup.data ? (
                <QrCode value={setup.data.otpauthUri} label={t('auth.qrAlt')} size={176} className="rounded-lg shadow-card" />
              ) : setup.isError ? (
                <div className="w-full">
                  <FormAlert message={errorMessage(setup.error, t('common.errorRetry'))} />
                </div>
              ) : (
                <Skeleton className="size-[176px] rounded-lg" aria-label={t('auth.preparing')} />
              )}
              {setup.data ? (
                <div className="min-w-0 flex-1 text-sm">
                  <div className="text-subtle">{t('auth.cantScan')}</div>
                  <code className="mt-1.5 block rounded-md border border-border bg-surface-2/70 px-3 py-2 font-mono text-[0.95rem] break-all text-fg select-all">
                    {formatSecret(setup.data.secret)}
                  </code>
                  <div className="mt-1.5 text-caption text-subtle">{setup.data.accountName}</div>
                  <a
                    href={setup.data.otpauthUri}
                    className="mt-3 inline-flex items-center gap-1.5 font-semibold text-primary hover:underline"
                  >
                    <Smartphone aria-hidden className="size-4" />
                    {t('auth.openInApp')}
                    <ExternalLink aria-hidden className="size-3.5" />
                  </a>
                </div>
              ) : null}
            </div>
          </div>
        </li>
        <li className="flex gap-3.5">
          <StepNumber n={3} />
          <form onSubmit={submit} noValidate className="grid min-w-0 flex-1 gap-3">
            <div>
              <div className="font-semibold">{steps[2]!.title}</div>
              <p className="text-sm text-muted">{steps[2]!.body}</p>
            </div>
            <CodeInput label={t('auth.code')} value={code} onChange={setCode} error={error} />
            <FormAlert message={formError} />
            <Button type="submit" size="lg" fullWidth loading={busy} disabled={!setup.data}>
              {t('auth.turnOn')}
            </Button>
          </form>
        </li>
      </ol>
      <SignOutLink />
    </AuthLayout>
  );
}

function StepNumber({ n }: { n: number }) {
  return (
    <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/14 text-sm font-bold text-primary tabular-nums">
      {n}
    </span>
  );
}

function VerifyStep() {
  const t = useAppT();
  const finish = useFinish();
  const { signOut } = useAuth();
  const [mode, setMode] = useState<'code' | 'recovery'>('code');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lastAuto = useRef('');

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    const body = mode === 'code' ? { code: value } : { recoveryCode: value };
    const parsed = mfaVerifySchema.safeParse(body);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message);
      return;
    }
    setError(undefined);
    setFormError(null);
    setBusy(true);
    try {
      await finish(await api.post<AuthSessionResponse>('/auth/staff/mfa/verify', parsed.data));
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        // Too many wrong codes: the API locked the account and ended this session. Another code
        // here would only get a confusing 401, so go back to sign-in and show the lock (with its time).
        rememberSignInNotice(errorMessage(err, t('common.errorRetry')));
        await signOut();
        return;
      }
      setFormError(errorMessage(err, t('common.errorRetry')));
      setValue('');
    } finally {
      setBusy(false);
    }
  };

  // Submit as soon as 6 digits are typed (once per value).
  useEffect(() => {
    const digits = value.replace(/\s/g, '');
    if (mode === 'code' && digits.length === 6 && lastAuto.current !== digits && !busy) {
      lastAuto.current = digits;
      void submit();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, mode]);

  return (
    <AuthLayout
      title={t('auth.verifyTitle')}
      subtitle={t('auth.verifySubtitle')}
      icon={
        <AuthIcon>
          <KeyRound aria-hidden />
        </AuthIcon>
      }
    >
      <form onSubmit={submit} noValidate className="grid gap-4">
        {mode === 'code' ? (
          <CodeInput label={t('auth.code')} value={value} onChange={setValue} error={error} autoFocus />
        ) : (
          <Input
            label={t('auth.recoveryCode')}
            hint={t('auth.recoveryHint')}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            error={error}
            className="font-mono tracking-wider"
            autoFocus
          />
        )}
        <FormAlert message={formError} />
        <Button type="submit" size="lg" fullWidth loading={busy}>
          {t('auth.verify')}
        </Button>
        <button
          type="button"
          className="justify-self-center text-sm font-semibold text-primary hover:underline"
          onClick={() => {
            setMode((m) => (m === 'code' ? 'recovery' : 'code'));
            setValue('');
            setError(undefined);
            setFormError(null);
          }}
        >
          {mode === 'code' ? t('auth.useRecovery') : t('auth.useAuthenticator')}
        </button>
      </form>
      <SignOutLink />
    </AuthLayout>
  );
}

function RecoveryStep({ response, account }: { response: MfaEnableResponse; account: string }) {
  const t = useAppT();
  const finish = useFinish();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <AuthLayout
      wide
      title={t('auth.recoveryTitle')}
      subtitle={t('auth.recoverySubtitle')}
      icon={
        <AuthIcon tone="success">
          <ShieldCheck aria-hidden />
        </AuthIcon>
      }
    >
      <RecoveryCodesList codes={response.recoveryCodes} account={account} />
      <div className="mt-6 grid gap-4">
        <Checkbox label={t('auth.recoverySaved')} checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <Button
          size="lg"
          fullWidth
          disabled={!saved}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            await finish(response);
          }}
        >
          {t('auth.continueToApp')}
        </Button>
      </div>
    </AuthLayout>
  );
}
