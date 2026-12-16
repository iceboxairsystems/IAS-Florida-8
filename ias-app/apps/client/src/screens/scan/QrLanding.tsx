import { Link, Navigate, useParams } from 'react-router';
import { motion } from 'motion/react';
import { ArrowRight, CalendarPlus, House, Phone, ScanLine } from 'lucide-react';
import { normalizeQrToken, qrPagePath } from '@ias/shared';
import { ErrorState, LogoMark, Spinner, buttonClasses, useFormatters } from '@ias/ui';
import { usePublicQrLanding, useQrLookup } from '../../api/portal';
import { AuthCard, AuthLayout } from '../../components/AuthLayout';
import { Splash } from '../../components/Guards';
import { ApiError } from '../../lib/api';
import { useSession } from '../../lib/auth';
import { COMPANY, telHref } from '../../lib/config';
import type { SignInLocationState } from '../auth/SignIn';
import { useAppT } from '../../i18n';
import { usePageTitle } from '../../lib/title';

/**
 * /q/:token — where a unit's QR sticker leads. Signed in: opens the unit's
 * page (only the customer it belongs to; anything else is "not on your
 * account"). Signed out: a short IAS Florida page to sign in (and come back
 * here) or call.
 */
export function QrLandingScreen() {
  const { token: raw = '' } = useParams();
  const session = useSession();
  const token = normalizeQrToken(raw);

  if (session.status === 'loading') return <Splash />;
  if (session.status === 'pending' || session.status === 'blocked') return <Navigate to="/pending" replace />;
  if (session.status === 'signedOut' || session.status === 'error') return <ScanWelcome path={qrPagePath(token ?? raw)} token={token} />;
  return <ScanResolve token={token} />;
}

/**
 * A technician who scanned the sticker with their own phone lands here too: a
 * discreet way into IAS Team, shown only when the API knows the staff link.
 */
function TechnicianLink({ token }: { token: string | null }) {
  const t = useAppT();
  const landing = usePublicQrLanding(token);
  const staffUrl = landing.data?.staffUrl;
  if (!staffUrl) return null;
  return (
    <p className="mt-4 text-caption text-subtle">
      {t('scan.technician')}{' '}
      <a href={staffUrl} className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline">
        {t('scan.openTeam')}
      </a>
    </p>
  );
}

function ScanResolve({ token }: { token: string | null }) {
  const t = useAppT();
  const lookup = useQrLookup(token);
  usePageTitle(t('scan.opening'));

  if (!token) return <NotYours token={null} />;
  if (lookup.data) return <Navigate to={`/equipment/${lookup.data.equipmentId}`} replace />;
  if (lookup.isError) {
    const missing = lookup.error instanceof ApiError && (lookup.error.status === 404 || lookup.error.status === 400);
    if (missing) return <NotYours token={token} />;
    return (
      <AuthLayout>
        <div className="flex flex-1 flex-col justify-center py-6">
          <AuthCard>
            <ErrorState
              title={t('common.error.title')}
              description={lookup.error instanceof ApiError && lookup.error.status === 0 ? t('common.error.offline') : t('common.error.body')}
              onRetry={() => void lookup.refetch()}
              retrying={lookup.isFetching}
            />
          </AuthCard>
        </div>
      </AuthLayout>
    );
  }
  return (
    <div className="grid min-h-dvh place-items-center bg-bg px-4" aria-busy="true">
      <p role="status" className="flex items-center gap-3 text-muted">
        <Spinner />
        {t('scan.opening')}
      </p>
    </div>
  );
}

/** Brand mark with a scan frame around it. */
function ScanBadge() {
  return (
    <div aria-hidden className="relative mx-auto mb-5 grid size-28 place-items-center">
      <span className="absolute inset-2 rounded-full bg-primary/20 blur-2xl" />
      <ScanLine className="absolute inset-0 size-28 text-primary/70" strokeWidth={1.1} />
      <LogoMark size={52} className="relative" />
    </div>
  );
}

function ScanWelcome({ path, token }: { path: string; token: string | null }) {
  const t = useAppT();
  const f = useFormatters();
  usePageTitle(t('scan.title'));
  const state: SignInLocationState = { from: path };
  return (
    <AuthLayout>
      <div className="flex flex-1 flex-col justify-center py-4 sm:py-8">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}>
          <AuthCard className="text-center">
            <ScanBadge />
            <div className="eyebrow mb-2 text-accent">{t('scan.eyebrow')}</div>
            <h1 className="font-display text-title leading-tight font-normal text-fg">{t('scan.title')}</h1>
            <p className="mx-auto mt-2 max-w-sm text-[0.9375rem] leading-relaxed text-muted">{t('scan.body')}</p>
            <div className="mt-6 flex flex-col gap-3">
              <Link to={`/sign-in?from=${encodeURIComponent(path)}`} state={state} className={buttonClasses({ size: 'lg', fullWidth: true })}>
                {t('scan.signIn')}
                <ArrowRight aria-hidden />
              </Link>
              <a href={telHref()} className={buttonClasses({ size: 'lg', variant: 'outline', fullWidth: true, className: 'tabular-nums' })}>
                <Phone aria-hidden />
                {t('scan.call', { phone: f.phone(COMPANY.phone) })}
              </a>
            </div>
            <p className="mt-3 text-caption text-subtle">{t('scan.callHint')}</p>
            <p className="mt-5 border-t border-border pt-4 text-sm text-muted">
              {t('scan.newHere')}{' '}
              <Link to="/register" className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline">
                {t('scan.register')}
              </Link>
            </p>
            <TechnicianLink token={token} />
          </AuthCard>
        </motion.div>
      </div>
    </AuthLayout>
  );
}

function NotYours({ token }: { token: string | null }) {
  const t = useAppT();
  const f = useFormatters();
  usePageTitle(t('scan.notYours.title'));
  return (
    <AuthLayout>
      <div className="flex flex-1 flex-col justify-center py-4 sm:py-8">
        <AuthCard className="text-center">
          <ScanBadge />
          <h1 className="font-display text-title leading-tight font-normal text-fg">{t('scan.notYours.title')}</h1>
          <p className="mx-auto mt-2 max-w-sm text-[0.9375rem] leading-relaxed text-muted">{t('scan.notYours.body')}</p>
          <div className="mt-6 flex flex-col gap-3">
            <a href={telHref()} className={buttonClasses({ size: 'lg', fullWidth: true, className: 'tabular-nums' })}>
              <Phone aria-hidden />
              {t('scan.call', { phone: f.phone(COMPANY.phone) })}
            </a>
            <Link to="/request" className={buttonClasses({ size: 'lg', variant: 'outline', fullWidth: true })}>
              <CalendarPlus aria-hidden />
              {t('scan.requestVisit')}
            </Link>
            <Link to="/my-home" className={buttonClasses({ variant: 'ghost', fullWidth: true })}>
              <House aria-hidden />
              {t('scan.goHome')}
            </Link>
          </div>
          <TechnicianLink token={token} />
        </AuthCard>
      </div>
    </AuthLayout>
  );
}
