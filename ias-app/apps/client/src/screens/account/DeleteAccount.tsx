import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { ShieldAlert, Snowflake } from 'lucide-react';
import type { AccountDeletedResponse } from '@ias/shared';
import { Button, Card, Input, buttonClasses } from '@ias/ui';
import { useMemberships } from '../../api/memberships';
import { AuthLayout } from '../../components/AuthLayout';
import { ClientShell } from '../../components/ClientShell';
import { Splash } from '../../components/Guards';
import { DrawnCheck } from '../../components/motion/DrawnCheck';
import { Page } from '../../components/Page';
import { useErrorMessage } from '../../components/QueryState';
import { api } from '../../lib/api';
import { useSession } from '../../lib/auth';
import { usePageTitle } from '../../lib/title';
import { useAppT } from '../../i18n';

/** Self-service account deletion (App Store / Google Play requirement). Works for pending accounts too. */
export function DeleteAccountScreen() {
  const session = useSession();
  const [deleted, setDeleted] = useState(false);
  if (!deleted) {
    if (session.status === 'loading') return <Splash />;
    if (session.status === 'signedOut' || session.status === 'error') return <Navigate to="/welcome" replace />;
  }
  const content = <DeleteAccount onDeleted={() => setDeleted(true)} deleted={deleted} active={session.status === 'active'} />;
  if (session.status === 'active' && !deleted) return <ClientShell>{content}</ClientShell>;
  return (
    <AuthLayout>
      <div className="py-6">{content}</div>
    </AuthLayout>
  );
}

function DeleteAccount({ onDeleted, deleted, active }: { onDeleted: () => void; deleted: boolean; active: boolean }) {
  const t = useAppT();
  usePageTitle(deleted ? t('delete.done.title') : t('delete.title'));
  const navigate = useNavigate();
  const session = useSession();
  const errorMessage = useErrorMessage();
  const memberships = useMemberships(active);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const word = t('delete.word');
  const hasMembership = memberships.data?.some((m) => m.status !== 'canceled' && !m.cancelAtPeriodEnd);

  if (deleted) {
    // The sentence lives here, in the language the person is reading (the API answers in the profile's language).
    return (
      <Card variant="glass" padding="lg" className="surface-lift text-center">
        <DrawnCheck size={80} className="mx-auto text-success" />
        <h1 role="status" className="mt-4 font-display text-title font-normal text-fg">
          {t('delete.done.title')}
        </h1>
        <p className="mx-auto mt-2 max-w-md text-[0.9375rem] text-muted">{t('delete.done.body')}</p>
        <Button
          size="lg"
          className="mt-6"
          onClick={async () => {
            await session.forget();
            navigate('/welcome', { replace: true });
          }}
        >
          {t('delete.done.home')}
        </Button>
      </Card>
    );
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (typed.trim().toUpperCase() !== word) {
      setError(t('delete.mismatch', { word }));
      return;
    }
    setBusy(true);
    try {
      await api.delete<AccountDeletedResponse>('/auth/portal/account');
      onDeleted();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title={t('delete.title')} backTo={active ? '/account' : '/pending'} width="narrow">
      <form className="flex flex-col gap-6" onSubmit={onSubmit} noValidate>
        <Card padding="lg" className="flex flex-col gap-4">
          <div className="flex items-start gap-3">
            <ShieldAlert aria-hidden className="mt-0.5 size-6 shrink-0 text-danger" />
            <p className="text-[0.9375rem] font-semibold text-fg">{t('delete.intro')}</p>
          </div>
          <ul className="flex list-disc flex-col gap-2 pl-6 text-[0.9375rem] leading-relaxed text-muted marker:text-subtle">
            <li>{t('delete.point1')}</li>
            <li>{t('delete.point2')}</li>
            <li>{t('delete.point3')}</li>
            <li>{t('delete.point4')}</li>
          </ul>
        </Card>
        {hasMembership ? (
          <Card variant="outline" className="flex flex-col items-start gap-3 border-warning/40">
            <p className="flex items-start gap-2 text-sm text-fg">
              <Snowflake aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
              {t('delete.hasMembership')}
            </p>
            <Link to="/membership" className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
              {t('delete.goMembership')}
            </Link>
          </Card>
        ) : null}
        <Input
          label={t('delete.confirmLabel', { word })}
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setError(null);
          }}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          error={error}
        />
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button variant="ghost" size="lg" onClick={() => navigate(active ? '/account' : '/pending')}>
            {t('delete.keep')}
          </Button>
          <Button type="submit" variant="danger" size="lg" loading={busy} disabled={typed.trim().toUpperCase() !== word}>
            {t('delete.submit')}
          </Button>
        </div>
      </form>
    </Page>
  );
}
