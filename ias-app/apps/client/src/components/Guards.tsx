import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { motion } from 'motion/react';
import { AuroraBackground, ErrorState, LogoMark } from '@ias/ui';
import { SessionProvider, useSession } from '../lib/auth';
import { LanguageSync } from '../lib/language';
import { returnPathFrom } from '../lib/signin';
import { useAppT } from '../i18n';
import type { SignInLocationState } from '../screens/auth/SignIn';

/** Brand splash while we find out who is signed in. */
export function Splash() {
  return (
    <div className="relative grid min-h-dvh place-items-center bg-bg" aria-busy="true">
      <AuroraBackground />
      <motion.div
        initial={{ opacity: 0, scale: 0.92 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        className="relative"
      >
        <span aria-hidden className="absolute inset-0 rounded-full bg-primary/25 blur-2xl" />
        <LogoMark size={64} title="IAS Florida" className="relative" />
      </motion.div>
    </div>
  );
}

function SessionError({ onRetry }: { onRetry: () => void }) {
  const t = useAppT();
  return (
    <div className="grid min-h-dvh place-items-center bg-bg px-4">
      <ErrorState title={t('common.error.title')} description={t('common.error.body')} onRetry={onRetry} />
    </div>
  );
}

/** Root of every route: session + language sync. */
export function RootRoute() {
  return (
    <SessionProvider>
      <LanguageSync />
      <Outlet />
    </SessionProvider>
  );
}

/** Pages for approved customers only. */
export function RequireActive() {
  const session = useSession();
  const location = useLocation();
  if (session.status === 'loading') return <Splash />;
  if (session.status === 'error') return <SessionError onRetry={() => void session.refresh()} />;
  if (session.status === 'signedOut') {
    const from = `${location.pathname}${location.search}`;
    if (location.pathname === '/' || session.signedOutOnPurpose) return <Navigate to="/welcome" replace />;
    const state: SignInLocationState = { from };
    return <Navigate to="/sign-in" replace state={state} />;
  }
  if (session.status === 'pending' || session.status === 'blocked') return <Navigate to="/pending" replace />;
  return <Outlet />;
}

/**
 * Welcome, sign-in and sign-up: skip them when already signed in. Right after
 * signing in this is what moves on, so it honors where the person was heading
 * (router state or ?from=, e.g. a scanned QR sticker).
 */
export function PublicOnly() {
  const session = useSession();
  const location = useLocation();
  if (session.status === 'loading') return <Splash />;
  if (session.status === 'active') return <Navigate to={returnPathFrom(location) ?? '/'} replace />;
  if (session.status === 'pending' || session.status === 'blocked') return <Navigate to="/pending" replace />;
  return <Outlet />;
}

/** Any signed-in customer, approved or not (e.g. deleting the account). */
export function RequireSignedIn({ children }: { children: ReactNode }) {
  const session = useSession();
  if (session.status === 'loading') return <Splash />;
  if (session.status === 'signedOut' || session.status === 'error') return <Navigate to="/welcome" replace />;
  return <>{children}</>;
}
