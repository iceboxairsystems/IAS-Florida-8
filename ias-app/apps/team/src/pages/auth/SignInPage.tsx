import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AlertCircle, ArrowRight, Info } from 'lucide-react';
import { Button, Input } from '@ias/ui';
import { staffLoginSchema } from '@ias/shared';
import { AuthLayout } from '../../components/AuthLayout';
import { PasswordInput } from '../../components/PasswordInput';
import { useAuth } from '../../auth/AuthProvider';
import { safeRedirect, takeSignInNotice } from '../../auth/logic';
import { apiFieldErrors, errorMessage, zodFieldErrors, type FieldErrors } from '../../lib/errors';
import { usePageTitle } from '../../lib/title';
import { useAppT } from '../../i18n';

export function SignInPage() {
  const t = useAppT();
  const { signIn, notice } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  // A message left by another screen (the two-step page after an account lock) is shown once.
  const [formError, setFormError] = useState<string | null>(() => takeSignInNotice());
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  usePageTitle(t('auth.signInTitle'));

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    // Required first: an empty field says what to type, not that an empty string is "invalid".
    const missing: FieldErrors = {};
    if (!email.trim()) missing.email = t('auth.emailRequired');
    if (!password) missing.password = t('auth.passwordRequired');
    if (Object.keys(missing).length) {
      setErrors(missing);
      return;
    }
    const parsed = staffLoginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const next = await signIn(parsed.data.email, parsed.data.password);
      if (next.phase === 'signed_in' && next.who) navigate(safeRedirect(params.get('from'), next.who.role), { replace: true });
      else if (next.phase === 'mfa_setup' || next.phase === 'mfa_verify')
        navigate(`/two-step${params.get('from') ? `?from=${encodeURIComponent(params.get('from')!)}` : ''}`, { replace: true });
    } catch (error) {
      setErrors(apiFieldErrors(error));
      setFormError(errorMessage(error, t('common.errorRetry')));
      setPassword('');
      passwordRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title={t('auth.signInTitle')} subtitle={t('auth.signInSubtitle')}>
      {notice ? (
        <div role="status" className="mb-5 flex items-start gap-2.5 rounded-md border border-info/25 bg-info/10 px-3.5 py-3 text-sm text-info">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          {notice === 'wrong_app' ? t('auth.wrongApp') : t('auth.sessionEnded')}
        </div>
      ) : null}
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        <Input
          label={t('auth.email')}
          type="email"
          name="email"
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
          required
          autoFocus
        />
        <PasswordInput
          ref={passwordRef}
          label={t('auth.password')}
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          required
          labelAside={
            <Link to="/forgot-password" className="-my-3 inline-flex items-center py-3 text-sm font-semibold text-primary hover:underline">
              {t('auth.forgot')}
            </Link>
          }
        />
        {formError ? (
          <div role="alert" className="flex items-start gap-2.5 rounded-md border border-danger/25 bg-danger/10 px-3.5 py-3 text-sm text-danger">
            <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
            {formError}
          </div>
        ) : null}
        <Button type="submit" size="lg" fullWidth loading={busy} iconRight={<ArrowRight aria-hidden />} className="mt-2">
          {t('auth.signIn')}
        </Button>
      </form>
      <p className="mt-6 text-center text-caption text-subtle">{t('auth.customerHint')}</p>
    </AuthLayout>
  );
}
