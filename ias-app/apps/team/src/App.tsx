import { Outlet, ScrollRestoration, createBrowserRouter, type RouteObject } from 'react-router';
import type { Permission } from '@ias/shared';
import { fieldRoutes } from './features/field';
import { estimateRoutes } from './features/estimates';
import { AuthProvider } from './auth/AuthProvider';
import { SignInPage } from './pages/auth/SignInPage';
import { TwoStepPage } from './pages/auth/TwoStepPage';
import { AcceptInvitePage, ForgotPasswordPage, ResetPasswordPage } from './pages/auth/PasswordPages';
import { HomeRedirect, NotFoundPage, PublicOnly, RequireAuth, RequirePermission, RouteError } from './shell/guards';
import { Shell } from './shell/Shell';
import { Splash } from './components/AuthLayout';
import { useAppT } from './i18n';

function Root() {
  return (
    <AuthProvider>
      <ScrollRestoration />
      <Outlet />
    </AuthProvider>
  );
}

/** Shown while the first code-split screen loads (keeps React Router from warning about a missing fallback). */
function RootFallback() {
  const t = useAppT();
  return <Splash label={t('auth.loadingSession')} />;
}

type Loader = () => Promise<Record<string, unknown>>;

/** A code-split screen behind a permission (the bundle for it loads on first visit). */
function screen(path: string, permission: Permission | null, load: Loader, exportName: string): RouteObject {
  const lazy = async () => ({ Component: (await load())[exportName] as React.ComponentType });
  if (!permission) return { path, lazy };
  return { path, element: <RequirePermission permission={permission} />, children: [{ index: true, lazy }] };
}

export const routes: RouteObject[] = [
  {
    element: <Root />,
    errorElement: <RouteError />,
    HydrateFallback: RootFallback,
    children: [
      { path: '/sign-in', element: <PublicOnly><SignInPage /></PublicOnly> },
      { path: '/forgot-password', element: <PublicOnly><ForgotPasswordPage /></PublicOnly> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
      { path: '/accept-invite', element: <AcceptInvitePage /> },
      { path: '/two-step', element: <TwoStepPage /> },
      // QR sticker print view: full page without the app shell (prints only the labels).
      {
        path: '/stickers',
        element: <RequireAuth />,
        children: [{ index: true, lazy: async () => ({ Component: (await import('./pages/stickers/StickersPage')).StickersPage }) }],
      },
      {
        element: (
          <RequireAuth>
            <Shell />
          </RequireAuth>
        ),
        children: [
          {
            errorElement: <RouteError />,
            children: [
              { index: true, element: <HomeRedirect /> },
              screen('/today', 'dashboard.office', () => import('./pages/today/TodayPage'), 'TodayPage'),
              screen('/schedule', 'jobs.schedule', () => import('./pages/schedule/SchedulePage'), 'SchedulePage'),
              screen('/jobs', 'jobs.read_all', () => import('./pages/jobs/JobsPage'), 'JobsPage'),
              screen('/jobs/new', 'jobs.schedule', () => import('./pages/jobs/NewJobPage'), 'NewJobPage'),
              screen('/jobs/:id', 'jobs.read_all', () => import('./pages/jobs/JobDetailPage'), 'JobDetailPage'),
              screen('/requests/:id?', 'requests.manage', () => import('./pages/requests/RequestsPage'), 'RequestsPage'),
              screen('/registrations', 'registrations.approve', () => import('./pages/registrations/RegistrationsPage'), 'RegistrationsPage'),
              screen('/customers', 'customers.read', () => import('./pages/customers/CustomersPage'), 'CustomersPage'),
              screen('/customers/new', 'customers.write', () => import('./pages/customers/NewCustomerPage'), 'NewCustomerPage'),
              screen('/customers/import', 'customers.write', () => import('./pages/customers/ImportCustomersPage'), 'ImportCustomersPage'),
              screen('/customers/:id', 'customers.read', () => import('./pages/customers/CustomerDetailPage'), 'CustomerDetailPage'),
              screen('/invoices', 'invoices.write', () => import('./pages/invoices/InvoicesPage'), 'InvoicesPage'),
              screen('/invoices/:id', 'payments.collect', () => import('./pages/invoices/InvoiceDetailPage'), 'InvoiceDetailPage'),
              screen('/memberships', 'customers.read', () => import('./pages/memberships/MembershipsPage'), 'MembershipsPage'),
              screen('/memberships/:id', 'customers.read', () => import('./pages/memberships/MembershipDetailPage'), 'MembershipDetailPage'),
              screen('/pricebook', 'pricebook.read', () => import('./pages/pricebook/PriceBookPage'), 'PriceBookPage'),
              screen('/team', 'team.manage', () => import('./pages/team/TeamPage'), 'TeamPage'),
              screen('/settings', 'settings.manage', () => import('./pages/settings/SettingsPage'), 'SettingsPage'),
              screen('/settings/messages', 'templates.manage', () => import('./pages/settings/TemplatesPage'), 'TemplatesPage'),
              screen('/settings/backups', 'backups.manage', () => import('./pages/settings/BackupsPage'), 'BackupsPage'),
              screen('/reports', 'reports.view', () => import('./pages/reports/ReportsPage'), 'ReportsPage'),
              screen('/me', null, () => import('./pages/profile/ProfilePage'), 'ProfilePage'),
              // Scanned sticker (same path as the customer app prints): the API decides who may see the unit.
              screen('/q/:token', null, () => import('./pages/qr/QrLandingPage'), 'QrLandingPage'),
              ...fieldRoutes,
              ...estimateRoutes,
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}
