import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, LogOut, MonitorSmartphone, ShieldCheck, ShieldOff, UserRound } from 'lucide-react';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  Dialog,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Skeleton,
  ThemeToggle,
  useI18n,
  useToast,
} from '@ias/ui';
import { totpCodeSchema, type Language, type MfaEnableResponse, type MfaSetupResponse, type RecoveryCodesResponse, type TeamMe } from '@ias/shared';
import { useAuth } from '../../auth/AuthProvider';
import { formatSecret } from '../../auth/logic';
import { NewPasswordFields } from '../../components/NewPasswordFields';
import { PasswordInput } from '../../components/PasswordInput';
import { QrCode } from '../../components/QrCode';
import { RecoveryCodesList } from '../../components/RecoveryCodes';
import { api } from '../../lib/api';
import { techColor } from '../../lib/colors';
import { apiFieldErrors, errorMessage } from '../../lib/errors';
import { usePageTitle } from '../../lib/title';
import { useAppT, usePlural } from '../../i18n';

export function ProfilePage() {
  const t = useAppT();
  usePageTitle(t('nav.profile'));
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<TeamMe>('/team/me') });
  if (me.isError && !me.data)
    return (
      <>
        <PageHeader title={t('nav.profile')} />
        <ErrorState onRetry={() => void me.refetch()} />
      </>
    );
  if (!me.data)
    return (
      <>
        <PageHeader title={t('nav.profile')} />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
          <Skeleton className="h-80 rounded-xl" />
          <Skeleton className="h-80 rounded-xl" />
        </div>
      </>
    );
  return <ProfileView me={me.data} />;
}

function ProfileView({ me }: { me: TeamMe }) {
  const t = useAppT();
  const p = usePlural();
  const toast = useToast();
  const qc = useQueryClient();
  const { setLanguage } = useI18n();
  const { patchWho, signOutEverywhere, signOut } = useAuth();
  const [name, setName] = useState(me.name);
  const [phone, setPhone] = useState(me.phone ?? '');
  const [language, setLang] = useState<Language>(me.language);
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pwErrors, setPwErrors] = useState<{ password?: string | undefined; confirm?: string | undefined; current?: string | undefined }>({});
  const [dialog, setDialog] = useState<'codes' | 'enable' | 'everywhere' | null>(null);

  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch<TeamMe>('/team/me', body),
    onSuccess: (data) => {
      qc.setQueryData(['me'], data);
      patchWho({ name: data.name, language: data.language });
    },
  });

  const saveProfile = async () => {
    try {
      const data = await update.mutateAsync({ name, phone: phone || null, language });
      setLanguage(data.language);
      toast.success(t('common.saved'));
    } catch (err) {
      toast.error(errorMessage(err, t('common.errorRetry')));
    }
  };

  const changePassword = async () => {
    if (password !== confirm) {
      setPwErrors({ confirm: t('auth.passwordsDontMatch') });
      return;
    }
    setPwErrors({});
    try {
      await update.mutateAsync({ currentPassword: current, newPassword: password });
      setCurrent('');
      setPassword('');
      setConfirm('');
      toast.success(t('profile.passwordChanged'));
    } catch (err) {
      const fields = apiFieldErrors(err);
      setPwErrors({ current: fields.currentPassword, password: fields.newPassword });
      if (!fields.currentPassword && !fields.newPassword) toast.error(errorMessage(err, t('common.errorRetry')));
    }
  };

  return (
    <>
      <PageHeader title={t('nav.profile')} subtitle={t('profile.subtitle')} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-2">
        <Card padding="lg">
          <div className="mb-5 flex items-center gap-4">
            <Avatar name={me.name} size="xl" color={techColor(me.color)} />
            <div className="min-w-0">
              <div className="truncate font-display text-heading">{me.name}</div>
              <div className="truncate text-sm text-muted">{me.email}</div>
              <Badge className="mt-1.5" tone="primary">
                {t(`role.${me.role}`)}
              </Badge>
            </div>
          </div>
          <div className="grid gap-4">
            <Input label={t('common.name')} value={name} onChange={(e) => setName(e.target.value)} />
            <Input label={t('profile.mobile')} hint={t('profile.mobileHint')} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} optional />
            <Select
              label={t('common.language')}
              value={language}
              onChange={(e) => setLang(e.target.value as Language)}
              options={[
                { value: 'es', label: t('common.lang.es') },
                { value: 'en', label: t('common.lang.en') },
              ]}
            />
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
              <div>
                <div className="text-sm font-semibold">{t('profile.theme')}</div>
                <div className="text-caption text-subtle">{t('profile.themeHint')}</div>
              </div>
              <ThemeToggle variant="segmented" />
            </div>
            <Button className="justify-self-end" loading={update.isPending} onClick={saveProfile} iconLeft={<UserRound aria-hidden />}>
              {t('common.saveChanges')}
            </Button>
          </div>
        </Card>

        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-6">
          <Card padding="lg">
            <CardHeader
              icon={me.mfaEnabled ? <ShieldCheck aria-hidden className="size-5 text-success" /> : <ShieldOff aria-hidden className="size-5 text-warning" />}
              title={t('auth.twoStepTitle')}
              action={me.mfaEnabled ? <Badge tone="success">{t('common.on')}</Badge> : <Badge tone="warning">{t('common.off')}</Badge>}
            />
            {me.mfaEnabled ? (
              <>
                <p className="text-sm text-muted">{t('profile.mfaOn')}</p>
                <p className="mt-2 text-sm font-semibold">{p('profile.codesLeft', me.recoveryCodesLeft)}</p>
                <Button className="mt-4" variant="secondary" iconLeft={<KeyRound aria-hidden />} onClick={() => setDialog('codes')}>
                  {t('profile.newCodes')}
                </Button>
              </>
            ) : (
              <>
                <p className="text-sm text-muted">{t('profile.mfaOff')}</p>
                <Button className="mt-4" variant="secondary" iconLeft={<ShieldCheck aria-hidden />} onClick={() => setDialog('enable')}>
                  {t('auth.turnOn')}
                </Button>
              </>
            )}
          </Card>

          <Card padding="lg">
            <CardHeader icon={<KeyRound aria-hidden className="size-5 text-primary" />} title={t('profile.password')} description={t('profile.passwordHint')} />
            <div className="grid gap-4">
              <PasswordInput label={t('profile.currentPassword')} autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} error={pwErrors.current} />
              <NewPasswordFields
                password={password}
                confirm={confirm}
                onPassword={setPassword}
                onConfirm={setConfirm}
                errors={pwErrors}
                context={{ email: me.email, name: me.name }}
              />
              <Button className="justify-self-end" variant="secondary" disabled={!current || password.length < 12} loading={update.isPending} onClick={changePassword}>
                {t('profile.changePassword')}
              </Button>
            </div>
          </Card>

          <Card padding="lg">
            <CardHeader icon={<MonitorSmartphone aria-hidden className="size-5 text-primary" />} title={t('profile.sessions')} description={t('profile.sessionsHint')} />
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" iconLeft={<LogOut aria-hidden />} onClick={() => void signOut()}>
                {t('nav.signOut')}
              </Button>
              <Button variant="danger" iconLeft={<LogOut aria-hidden />} onClick={() => setDialog('everywhere')}>
                {t('profile.signOutEverywhere')}
              </Button>
            </div>
          </Card>
        </div>
      </div>

      {dialog === 'codes' ? <NewCodesDialog email={me.email} onClose={() => setDialog(null)} /> : null}
      {dialog === 'enable' ? <EnableMfaDialog email={me.email} onClose={() => setDialog(null)} /> : null}
      <ConfirmDialog
        open={dialog === 'everywhere'}
        onClose={() => setDialog(null)}
        danger
        title={t('profile.signOutEverywhere')}
        description={t('profile.signOutEverywhereBody')}
        confirmLabel={t('profile.signOutEverywhere')}
        onConfirm={async () => {
          try {
            await signOutEverywhere();
          } catch (err) {
            toast.error(errorMessage(err, t('common.errorRetry')));
          }
        }}
      />
    </>
  );
}

function NewCodesDialog({ email, onClose }: { email: string; onClose: () => void }) {
  const t = useAppT();
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | undefined>();
  const run = useMutation({ mutationFn: (c: string) => api.post<RecoveryCodesResponse>('/auth/staff/mfa/recovery-codes', { code: c }) });
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={codes ? t('auth.recoveryTitle') : t('profile.newCodes')}
      description={codes ? t('auth.recoverySubtitle') : t('profile.newCodesBody')}
      footer={
        codes ? (
          <Button onClick={onClose}>{t('common.done')}</Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              loading={run.isPending}
              onClick={async () => {
                const parsed = totpCodeSchema.safeParse(code);
                if (!parsed.success) {
                  setError(parsed.error.issues[0]?.message);
                  return;
                }
                try {
                  const r = await run.mutateAsync(parsed.data);
                  setCodes(r.recoveryCodes);
                  void qc.invalidateQueries({ queryKey: ['me'] });
                } catch (err) {
                  setError(errorMessage(err, t('common.errorRetry')));
                }
              }}
            >
              {t('profile.generate')}
            </Button>
          </>
        )
      }
    >
      {codes ? (
        <RecoveryCodesList codes={codes} account={email} />
      ) : (
        <Input label={t('auth.code')} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} error={error} className="font-mono text-xl! tracking-[0.3em]" />
      )}
    </Dialog>
  );
}

/** Optional two-step verification for technicians (owner/dispatcher set it up at first sign-in). */
function EnableMfaDialog({ email, onClose }: { email: string; onClose: () => void }) {
  const t = useAppT();
  const qc = useQueryClient();
  const { applySession } = useAuth();
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<MfaSetupResponse | null>(null);
  const [code, setCode] = useState('');
  const [done, setDone] = useState<MfaEnableResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      setSetup(await api.post<MfaSetupResponse>('/auth/staff/mfa/setup', { password }));
    } catch (err) {
      setError(errorMessage(err, t('common.errorRetry')));
    } finally {
      setBusy(false);
    }
  };
  const enable = async () => {
    const parsed = totpCodeSchema.safeParse(code);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<MfaEnableResponse>('/auth/staff/mfa/enable', { code: parsed.data });
      setDone(r);
      await applySession(r);
      void qc.invalidateQueries({ queryKey: ['me'] });
    } catch (err) {
      setError(errorMessage(err, t('common.errorRetry')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={done ? t('auth.recoveryTitle') : t('auth.enrollTitle')}
      description={done ? t('auth.recoverySubtitle') : setup ? t('auth.enrollStep2Body') : t('profile.confirmPassword')}
      footer={
        done ? (
          <Button onClick={onClose}>{t('common.done')}</Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button loading={busy} onClick={setup ? enable : start} disabled={setup ? !code : !password}>
              {setup ? t('auth.turnOn') : t('common.continue')}
            </Button>
          </>
        )
      }
    >
      {done ? (
        <RecoveryCodesList codes={done.recoveryCodes} account={email} />
      ) : setup ? (
        <div className="grid gap-4">
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
            <QrCode value={setup.otpauthUri} label={t('auth.qrAlt')} size={168} />
            <div className="min-w-0 flex-1 text-sm">
              <div className="text-subtle">{t('auth.cantScan')}</div>
              <code className="mt-1.5 block rounded-md border border-border bg-surface-2/70 px-3 py-2 font-mono break-all select-all">{formatSecret(setup.secret)}</code>
            </div>
          </div>
          <Input label={t('auth.code')} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="font-mono text-xl! tracking-[0.3em]" />
        </div>
      ) : (
        <PasswordInput label={t('auth.password')} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      )}
      {error ? (
        <p role="alert" className="mt-3 rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}
