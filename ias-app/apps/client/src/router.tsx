import { Navigate, createBrowserRouter, useParams, type RouteObject } from 'react-router';
import { ClientLayoutRoute } from './components/ClientShell';
import { PublicOnly, RequireActive, RootRoute, Splash } from './components/Guards';
import { AccountScreen } from './screens/account/Account';
import { PendingScreen } from './screens/auth/Pending';
import { RegisterScreen } from './screens/auth/Register';
import { SignInScreen } from './screens/auth/SignIn';
import { WelcomeScreen } from './screens/auth/Welcome';
import { BillingScreen } from './screens/billing/Billing';
import { EstimateDetailScreen } from './screens/billing/EstimateDetail';
import { InvoiceDetailScreen } from './screens/billing/InvoiceDetail';
import { PaymentResultScreen } from './screens/billing/PaymentResult';
import { HomeScreen } from './screens/Home';
import { NotFoundScreen, RouteError } from './screens/NotFound';
import { EquipmentDetailScreen } from './screens/property/EquipmentDetail';
import { MyHomeScreen } from './screens/property/MyHome';
import { QrLandingScreen } from './screens/scan/QrLanding';
import { RequestVisitScreen } from './screens/visits/RequestVisit';
import { VisitDetailScreen } from './screens/visits/VisitDetail';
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
          { path: 'register', element: <RegisterScreen /> },
        ],
      },
      { path: 'pending', element: <PendingScreen /> },
      // A unit's QR sticker: works signed in or not.
      { path: 'q/:token', element: <QrLandingScreen /> },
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
              { path: 'equipment/:id', element: <EquipmentDetailScreen /> },
              { path: 'visits', element: <VisitsScreen /> },
              { path: 'visits/:id', element: <VisitDetailScreen /> },
              { path: 'request', element: <RequestVisitScreen /> },
              { path: 'requests/:id?', element: <RequestRedirect /> },
              { path: 'billing', element: <BillingScreen /> },
              { path: 'estimates', element: <Navigate to="/billing?tab=estimates" replace /> },
              { path: 'estimates/:id', element: <EstimateDetailScreen /> },
              { path: 'estimates/:id/sign', lazy: async () => ({ Component: (await import('./screens/billing/SignEstimate')).SignEstimateScreen }) },
              { path: 'invoices', element: <Navigate to="/billing?tab=bills" replace /> },
              { path: 'invoices/:id', element: <InvoiceDetailScreen /> },
              {
                path: 'invoices/:id/pay',
                lazy: async () => ({ Component: (await import('./screens/billing/PayInvoice')).PayInvoiceScreen }),
              },
              { path: 'invoices/:id/paid', element: <PaymentResultScreen /> },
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
              { path: 'account', element: <AccountScreen /> },
              { path: '*', element: <NotFoundScreen /> },
            ],
          },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
