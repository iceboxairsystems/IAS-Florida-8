import { createBrowserRouter, type RouteObject } from 'react-router';
import { ClientLayoutRoute } from './components/ClientShell';
import { PublicOnly, RequireActive, RootRoute } from './components/Guards';
import { RouteError, NotFoundScreen } from './screens/NotFound';
import { PendingScreen } from './screens/auth/Pending';
import { RegisterScreen } from './screens/auth/Register';
import { SignInScreen } from './screens/auth/SignIn';
import { WelcomeScreen } from './screens/auth/Welcome';
import { HomeScreen } from './screens/Home';

export const routes: RouteObject[] = [
  {
    element: <RootRoute />,
    errorElement: <RouteError />,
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
      {
        element: <RequireActive />,
        children: [
          {
            element: <ClientLayoutRoute />,
            errorElement: <RouteError />,
            children: [
              { index: true, element: <HomeScreen /> },
              { path: '*', element: <NotFoundScreen /> },
            ],
          },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
