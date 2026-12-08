import { Navigate, createBrowserRouter, useParams, type RouteObject } from 'react-router';
import { ClientLayoutRoute } from './components/ClientShell';
import { PublicOnly, RequireActive, RootRoute, Splash } from './components/Guards';
import { SignInScreen } from './screens/auth/SignIn';
import { WelcomeScreen } from './screens/auth/Welcome';
import { BillingScreen } from './screens/billing/Billing';
import { HomeScreen } from './screens/Home';
import { NotFoundScreen, RouteError } from './screens/NotFound';
import { MyHomeScreen } from './screens/property/MyHome';
import { VisitsScreen } from './screens/visits/Visits';

/** Old or shared links to a request open the requests tab. */
function RequestRedirect() {
  const { id } = useParams();
  return <Navigate to={`/visits?tab=requests${id ? `#${id}` : ''}`} replace />;
}

export const routes: RouteObject[] = [
  {
    element: <RootRoute />,
    errorElement: <RouteError />,
    hydrateFallbackElement: <Splash />,
    children: [
      {
        element: <PublicOnly />,
        children: [
          { path: 'welcome', element: <WelcomeScreen /> },
          { path: 'sign-in', element: <SignInScreen /> },
          { path: 'register', lazy: async () => ({ Component: (await import('./screens/auth/Register')).RegisterScreen }) },
        ],
      },
      { path: 'pending', lazy: async () => ({ Component: (await import('./screens/auth/Pending')).PendingScreen }) },
      // A unit's QR sticker: works signed in or not.
      { path: 'q/:token', lazy: async () => ({ Component: (await import('./screens/scan/QrLanding')).QrLandingScreen }) },
      { path: 'account/delete', lazy: async () => ({ Component: (await import('./screens/account/DeleteAccount')).DeleteAccountScreen }) },
      {
        element: <RequireActive />,
        children: [
          // Print view of a unit's sticker: full page, no app shell.
          {
            path: 'equipment/:id/sticker',
            lazy: async () => ({ Component: (await import('./screens/property/EquipmentSticker')).EquipmentStickerScreen }),
          },
          {
            element: <ClientLayoutRoute />,
            errorElement: <RouteError />,
            children: [
              { index: true, element: <HomeScreen /> },
              { path: 'my-home', element: <MyHomeScreen /> },
              { path: 'my-home/new', lazy: async () => ({ Component: (await import('./screens/property/AddProperty')).AddPropertyScreen }) },
              { path: 'equipment/:id', lazy: async () => ({ Component: (await import('./screens/property/EquipmentDetail')).EquipmentDetailScreen }) },
              { path: 'visits', element: <VisitsScreen /> },
              { path: 'visits/:id', lazy: async () => ({ Component: (await import('./screens/visits/VisitDetail')).VisitDetailScreen }) },
              { path: 'request', lazy: async () => ({ Component: (await import('./screens/visits/RequestVisit')).RequestVisitScreen }) },
              { path: 'requests/:id?', element: <RequestRedirect /> },
              { path: 'billing', element: <BillingScreen /> },
              { path: 'estimates', element: <Navigate to="/billing?tab=estimates" replace /> },
              { path: 'estimates/:id', lazy: async () => ({ Component: (await import('./screens/billing/EstimateDetail')).EstimateDetailScreen }) },
              { path: 'estimates/:id/sign', lazy: async () => ({ Component: (await import('./screens/billing/SignEstimate')).SignEstimateScreen }) },
              { path: 'invoices', element: <Navigate to="/billing?tab=bills" replace /> },
              { path: 'invoices/:id', lazy: async () => ({ Component: (await import('./screens/billing/InvoiceDetail')).InvoiceDetailScreen }) },
              {
                path: 'invoices/:id/pay',
                lazy: async () => ({ Component: (await import('./screens/billing/PayInvoice')).PayInvoiceScreen }),
              },
              { path: 'invoices/:id/paid', lazy: async () => ({ Component: (await import('./screens/billing/PaymentResult')).PaymentResultScreen }) },
              { path: 'payments', lazy: async () => ({ Component: (await import('./screens/billing/PaymentHistory')).PaymentHistoryScreen }) },
              { path: 'payment-methods', lazy: async () => ({ Component: (await import('./screens/billing/PaymentMethods')).PaymentMethodsScreen }) },
              {
                path: 'payment-methods/new',
                lazy: async () => ({ Component: (await import('./screens/billing/AddPaymentMethod')).AddPaymentMethodScreen }),
              },
              {
                path: 'payment-methods/return',
                lazy: async () => ({ Component: (await import('./screens/billing/AddPaymentMethod')).SetupReturnScreen }),
              },
              { path: 'membership', lazy: async () => ({ Component: (await import('./screens/membership/MembershipHub')).MembershipHubScreen }) },
              { path: 'membership/join', lazy: async () => ({ Component: (await import('./screens/membership/JoinMembership')).JoinMembershipScreen }) },
              { path: 'memberships', element: <Navigate to="/membership" replace /> },
              { path: 'memberships/:id', lazy: async () => ({ Component: (await import('./screens/membership/MembershipDetail')).MembershipDetailScreen }) },
              { path: 'account', lazy: async () => ({ Component: (await import('./screens/account/Account')).AccountScreen }) },
              { path: '*', element: <NotFoundScreen /> },
            ],
          },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
