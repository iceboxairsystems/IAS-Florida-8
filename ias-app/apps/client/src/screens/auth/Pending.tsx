import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { motion } from 'motion/react';
import { Hourglass, LogOut, Phone, RefreshCw, ShieldX } from 'lucide-react';
import { Button, buttonClasses, useFormatters, useI18n } from '@ias/ui';
import { useBusiness } from '../../api/business';
import { AuthCard, AuthLayout } from '../../components/AuthLayout';
import { useErrorMessage } from '../../components/QueryState';
import { sessionStatusOf, useSession } from '../../lib/auth';
import { hoursText } from '../../lib/billing';
import { COMPANY, telHref } from '../../lib/config';
import { usePageTitle } from '../../lib/title';
import { firstName } from '../../lib/visits';
import { useAppT } from '../../i18n';

/** Signed in, but the office hasn't approved the account yet (or it was refused). */
export function PendingScreen() {
  const t = useAppT();
  const f = useFormatters();
  const { language } = useI18n();
  const navigate = useNavigate();
  const session = useSession();
  const business = useBusiness();
  const errorMessage = useErrorMessage();
  const [checking, setChecking] = useState(false);
  const [stillPending, setStillPending] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  usePageTitle(session.status === 'blocked' ? t('blocked.title') : t('pending.title'));

  // Look again every minute while this screen is open.
  useEffect(() => {
    if (session.status !== 'pending') return;
    const timer = window.setInterval(() => void session.refresh(), 60_000);
    return () => window.clearInterval(timer);
  }, [session]);

  if (session.status === 'loading') return null;
  if (session.status === 'signedOut') return <Navigate to="/welcome" replace />;
  if (session.status === 'active') return <Navigate to="/" replace />;

  const blocked = session.status === 'blocked';

  const check = async () => {
    setChecking(true);
    setStillPending(false);
    setCheckError(null);
    const result = await session.refresh();
    setChecking(false);
    // "Still in review" only when the office really answered that; a failed check says so.
    if (result.isError) setCheckError(errorMessage(result.error));
    else if (sessionStatusOf(result.data) === 'pending') setStillPending(true);
  };

  const signOut = async () => {
    await session.signOut();
    navigate('/welcome', { replace: true });
  };

  return (
    <AuthLayout>
      <div className="flex flex-1 flex-col justify-center py-4 sm:py-8">
        <AuthCard className="text-center">
          <motion.span
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 20 }}
            className="relative mx-auto mb-5 grid size-20 place-items-center"
          >
            <span aria-hidden className="absolute inset-0 rounded-full bg-primary/18 blur-xl" />
            <span className={blocked ? 'relative grid size-20 place-items-center rounded-full border border-danger/30 bg-danger/10 text-danger' : 'relative grid size-20 place-items-center rounded-full border border-primary/30 bg-surface-2 text-primary shadow-glow-ice'}>
              {blocked ? <ShieldX aria-hidden className="size-9" strokeWidth={1.6} /> : <Hourglass aria-hidden className="size-9" strokeWidth={1.6} />}
            </span>
          </motion.span>

          {blocked ? (
            <>
              <h1 className="font-display text-title font-normal text-fg">{t('blocked.title')}</h1>
              <p className="mx-auto mt-2 max-w-sm text-[0.9375rem] text-muted">{t('blocked.body')}</p>
            </>
          ) : (
            <>
              <div className="eyebrow mb-2 text-accent">{t('pending.eyebrow')}</div>
              <h1 className="font-display text-title font-normal text-fg">{t('pending.title')}</h1>
              <p className="mx-auto mt-2 max-w-sm text-[0.9375rem] text-muted">
                {t('pending.body', { name: firstName(session.who?.name) || '' })}
              </p>
              <div className="mt-6 rounded-lg border border-border bg-surface-2/60 p-4 text-left">
                <h2 className="text-sm font-bold text-fg">{t('pending.next')}</h2>
                <ol className="mt-3 flex flex-col gap-3">
                  {(['pending.step1', 'pending.step2', 'pending.step3'] as const).map((key, index) => (
                    <li key={key} className="flex gap-3 text-sm text-muted">
                      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/15 text-caption font-bold text-primary">
                        {index + 1}
                      </span>
                      <span className="pt-0.5">{t(key)}</span>
                    </li>
                  ))}
                </ol>
                <p className="mt-4 border-t border-border pt-3 text-caption text-subtle">
                  {t('pending.hours', { hours: hoursText(business.officeHours, language) })}
                </p>
              </div>
            </>
          )}

          <div className="mt-6 flex flex-col gap-3">
            {!blocked ? (
              <Button size="lg" fullWidth onClick={check} loading={checking} iconLeft={<RefreshCw aria-hidden />}>
                {t('pending.check')}
              </Button>
            ) : null}
            {stillPending && !checking && !blocked ? (
              <p role="status" className="text-sm text-muted">
                {t('pending.stillPending')}
              </p>
            ) : null}
            {checkError && !checking ? (
              <p role="alert" className="text-sm text-danger">
                {checkError}
              </p>
            ) : null}
            <a href={telHref()} className={buttonClasses({ variant: blocked ? 'primary' : 'outline', size: 'lg', fullWidth: true })}>
              <Phone aria-hidden />
              {t('pending.callOffice')} · {f.phone(COMPANY.phone)}
            </a>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 border-t border-border pt-4">
            <Button variant="ghost" onClick={signOut} iconLeft={<LogOut aria-hidden />}>
              {t('common.signOut')}
            </Button>
            <Link to="/account/delete" className="inline-flex min-h-11 items-center text-sm font-semibold text-danger hover:underline">
              {t('pending.deleteRequest')}
            </Link>
          </div>
        </AuthCard>
      </div>
    </AuthLayout>
  );
}
