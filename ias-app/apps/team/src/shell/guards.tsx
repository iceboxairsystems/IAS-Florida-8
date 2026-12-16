import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { Lock, RefreshCw, SearchX } from 'lucide-react';
import { Button, EmptyState, ErrorState } from '@ias/ui';
import type { Permission } from '@ias/shared';
import { useAuth } from '../auth/AuthProvider';
import { hasPermission, homePathFor, safeRedirect } from '../auth/logic';
import { Splash } from '../components/AuthLayout';
import { LinkButton } from '../components/LinkButton';
import { useAppT } from '../i18n';
import { usePageTitle } from '../lib/title';

function SessionError() {
  const t = useAppT();
  const { refresh } = useAuth();
  return (
    <div className="grid min-h-dvh place-items-center bg-bg p-6">
      <ErrorState title={t('auth.sessionError')} description={t('auth.sessionErrorBody')} onRetry={() => void refresh()} />
    </div>
  );
}

/** Everything under it needs a fully signed-in staff session. */
export function RequireAuth({ children }: { children?: ReactNode }) {
  const t = useAppT();
  const { phase } = useAuth();
  const location = useLocation();
  if (phase === 'loading') return <Splash label={t('auth.loadingSession')} />;
  if (phase === 'error') return <SessionError />;
  if (phase === 'mfa_setup' || phase === 'mfa_verify')
    return <Navigate to={`/two-step?from=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (phase !== 'signed_in') {
    const from = location.pathname + location.search;
    return <Navigate to={from && from !== '/' ? `/sign-in?from=${encodeURIComponent(from)}` : '/sign-in'} replace />;
  }
  return children ?? <Outlet />;
}

/** Sign-in and forgot-password: skip them when already signed in. */
export function PublicOnly({ children }: { children?: ReactNode }) {
  const t = useAppT();
  const { phase, who } = useAuth();
  const location = useLocation();
  if (phase === 'loading') return <Splash label={t('auth.loadingSession')} />;
  if (phase === 'signed_in' && who) {
    const from = new URLSearchParams(location.search).get('from');
    return <Navigate to={safeRedirect(from, who.role)} replace />;
  }
  if (phase === 'mfa_setup' || phase === 'mfa_verify') return <Navigate to={`/two-step${location.search}`} replace />;
  return children ?? <Outlet />;
}

/** "/" → the role's home. */
export function HomeRedirect() {
  const { who } = useAuth();
  return <Navigate to={who ? homePathFor(who.role) : '/sign-in'} replace />;
}

/** Hides a screen from roles without the permission (the API would refuse anyway). */
export function RequirePermission({ permission, children }: { permission: Permission; children?: ReactNode }) {
  const { who } = useAuth();
  if (!hasPermission(who, permission)) return <NoAccess />;
  return children ?? <Outlet />;
}

export function NoAccess() {
  const t = useAppT();
  const { who } = useAuth();
  usePageTitle(t('common.noAccess'));
  return (
    <div className="py-16">
      <EmptyState
        icon={Lock}
        title={t('common.noAccess')}
        description={t('common.noAccessBody')}
        action={<LinkButton to={who ? homePathFor(who.role) : '/'}>{t('common.goHome')}</LinkButton>}
      />
    </div>
  );
}

export function NotFoundPage() {
  const t = useAppT();
  const { who } = useAuth();
  usePageTitle(t('common.notFound'));
  return (
    <div className="py-16">
      <EmptyState
        icon={SearchX}
        title={t('common.notFound')}
        description={t('common.notFoundBody')}
        action={<LinkButton to={who ? homePathFor(who.role) : '/'}>{t('common.goHome')}</LinkButton>}
      />
    </div>
  );
}

/** Router error boundary: a crash in one screen never blanks the whole app. */
export function RouteError() {
  const t = useAppT();
  return (
    <div className="grid min-h-[60dvh] place-items-center p-6">
      <EmptyState
        icon={RefreshCw}
        title={t('common.error')}
        description={t('common.errorRetry')}
        action={
          <Button onClick={() => window.location.reload()} iconLeft={<RefreshCw aria-hidden />}>
            {t('common.refresh')}
          </Button>
        }
      />
    </div>
  );
}
