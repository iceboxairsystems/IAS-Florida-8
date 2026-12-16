import { useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { AlertCircle, CheckCircle2, KeyRound, Link2Off, MailCheck, UserPlus } from 'lucide-react';
import { Button, Input } from '@ias/ui';
import { LinkButton } from '../../components/LinkButton';
import {
  actionTokenFromHash,
  forgotPasswordSchema,
  newPasswordSchema,
  type AcceptedResponse,
  type AuthSessionResponse,
  PASSWORD_MAX_LENGTH,
} from '@ias/shared';
import { AuthIcon, AuthLayout } from '../../components/AuthLayout';
import { NewPasswordFields } from '../../components/NewPasswordFields';
import { useAuth } from '../../auth/AuthProvider';
import { safeRedirect } from '../../auth/logic';
import { api } from '../../lib/api';
import { apiFieldErrors, errorMessage } from '../../lib/errors';
import { usePageTitle } from '../../lib/title';
import { useAppT } from '../../i18n';

function FormAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-md border border-danger/25 bg-danger/10 px-3.5 py-3 text-sm text-danger">
      <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
      {message}
    </div>
  );
}

export function ForgotPasswordPage() {
  const t = useAppT();
  usePageTitle(t('auth.forgotTitle'));
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message);
      return;
    }
    setError(undefined);
    setFormError(null);
    setBusy(true);
    try {
      await api.post<AcceptedResponse>('/auth/staff/forgot-password', parsed.data);
      setSentTo(parsed.data.email);
    } catch (err) {
      setFormError(errorMessage(err, t('common.errorRetry')));
    } finally {
      setBusy(false);
    }
  };

  if (sentTo)
    return (
      <AuthLayout
        title={t('auth.forgotSent')}
        subtitle={t('auth.forgotSentBody', { email: sentTo })}
        icon={
          <AuthIcon tone="success">
            <MailCheck aria-hidden />
          </AuthIcon>
        }
      >
        <LinkButton to="/sign-in" variant="secondary" size="lg" fullWidth>
          {t('auth.backToSignIn')}
        </LinkButton>
      </AuthLayout>
    );

  return (
    <AuthLayout
      title={t('auth.forgotTitle')}
      subtitle={t('auth.forgotSubtitle')}
      icon={
        <AuthIcon>
          <KeyRound aria-hidden />
        </AuthIcon>
      }
    >
      <form onSubmit={submit} noValidate className="grid gap-4">
        <Input
          label={t('auth.email')}
          type="email"
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={error}
          required
          autoFocus
        />
        <FormAlert message={formError} />
        <Button type="submit" size="lg" fullWidth loading={busy}>
          {t('auth.sendLink')}
        </Button>
      </form>
      <div className="mt-6 text-center">
        <Link to="/sign-in" className="text-sm font-semibold text-primary hover:underline">
          {t('auth.backToSignIn')}
        </Link>
      </div>
    </AuthLayout>
  );
}

function InvalidLink() {
  const t = useAppT();
  return (
    <AuthLayout
      title={t('auth.linkInvalid')}
      subtitle={t('auth.linkInvalidBody')}
      icon={
        <AuthIcon tone="danger">
          <Link2Off aria-hidden />
        </AuthIcon>
      }
    >
      <div className="grid gap-3">
        <LinkButton to="/forgot-password" size="lg" fullWidth>
          {t('auth.sendLink')}
        </LinkButton>
        <LinkButton to="/sign-in" variant="ghost" fullWidth>
          {t('auth.backToSignIn')}
        </LinkButton>
      </div>
    </AuthLayout>
  );
}

/** Shared form for the reset and invite pages (token from the URL fragment, never sent to servers in logs). */
function useNewPasswordForm() {
  const t = useAppT();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ password?: string | undefined; confirm?: string | undefined }>({});
  const validate = (): string | null => {
    const parsed = newPasswordSchema.safeParse(password);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setErrors({ password: issue?.code === 'too_big' ? t('auth.pwTooLong', { max: PASSWORD_MAX_LENGTH }) : t('auth.pwTooShort') });
      return null;
    }
    if (password !== confirm) {
      setErrors({ confirm: t('auth.passwordsDontMatch') });
      return null;
    }
    setErrors({});
    return parsed.data;
  };
  return { password, confirm, setPassword, setConfirm, errors, setErrors, validate };
}

export function ResetPasswordPage() {
  const t = useAppT();
  usePageTitle(t('auth.resetTitle'));
  const location = useLocation();
  const token = useMemo(() => actionTokenFromHash(location.hash), [location.hash]);
  const form = useNewPasswordForm();
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!token) return <InvalidLink />;
  if (done)
    return (
      <AuthLayout
        title={t('auth.resetDone')}
        subtitle={t('auth.resetDoneBody')}
        icon={
          <AuthIcon tone="success">
            <CheckCircle2 aria-hidden />
          </AuthIcon>
        }
      >
        <LinkButton to="/sign-in" size="lg" fullWidth>
          {t('auth.signIn')}
        </LinkButton>
      </AuthLayout>
    );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const password = form.validate();
    if (!password) return;
    setFormError(null);
    setBusy(true);
    try {
      await api.post<AcceptedResponse>('/auth/staff/reset-password', { token, password });
      window.history.replaceState(null, '', window.location.pathname);
      setDone(true);
    } catch (err) {
      const fields = apiFieldErrors(err);
      form.setErrors({ password: fields.password });
      setFormError(fields.password ? null : errorMessage(err, t('common.errorRetry')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title={t('auth.resetTitle')}
      subtitle={t('auth.resetSubtitle')}
      icon={
        <AuthIcon>
          <KeyRound aria-hidden />
        </AuthIcon>
      }
    >
      <form onSubmit={submit} noValidate className="grid gap-4">
        <NewPasswordFields
          password={form.password}
          confirm={form.confirm}
          onPassword={form.setPassword}
          onConfirm={form.setConfirm}
          errors={form.errors}
        />
        <FormAlert message={formError} />
        <Button type="submit" size="lg" fullWidth loading={busy}>
          {t('auth.setPassword')}
        </Button>
      </form>
    </AuthLayout>
  );
}

export function AcceptInvitePage() {
  const t = useAppT();
  usePageTitle(t('auth.inviteTitle'));
  const location = useLocation();
  const navigate = useNavigate();
  const { applySession } = useAuth();
  const token = useMemo(() => actionTokenFromHash(location.hash), [location.hash]);
  const form = useNewPasswordForm();
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!token) return <InvalidLink />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const password = form.validate();
    if (!password) return;
    setFormError(null);
    setBusy(true);
    try {
      const response = await api.post<AuthSessionResponse>('/auth/staff/accept-invite', { token, password });
      window.history.replaceState(null, '', window.location.pathname);
      const next = await applySession(response);
      if (next.phase === 'signed_in' && next.who) navigate(safeRedirect(null, next.who.role), { replace: true });
      else navigate('/two-step', { replace: true });
    } catch (err) {
      const fields = apiFieldErrors(err);
      form.setErrors({ password: fields.password });
      setFormError(fields.password ? null : errorMessage(err, t('common.errorRetry')));
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title={t('auth.inviteTitle')}
      subtitle={t('auth.inviteSubtitle')}
      icon={
        <AuthIcon tone="accent">
          <UserPlus aria-hidden />
        </AuthIcon>
      }
    >
      <form onSubmit={submit} noValidate className="grid gap-4">
        <NewPasswordFields
          password={form.password}
          confirm={form.confirm}
          onPassword={form.setPassword}
          onConfirm={form.setConfirm}
          errors={form.errors}
        />
        <FormAlert message={formError} />
        <Button type="submit" size="lg" fullWidth loading={busy}>
          {t('auth.activate')}
        </Button>
      </form>
    </AuthLayout>
  );
}
