/**
 * Estimates area of IAS Team (used by the office AND by technicians on site).
 * Owner: technician-app agent. The shell imports exactly these exports:
 *
 * - `estimateRoutes`: route objects (absolute paths, e.g. "/estimates",
 *   "/estimates/:id") mounted under the authenticated layout.
 * - `estimateNav`: navigation entry for the office sidebar.
 * - `estimateDictionaries`: { en, es } strings, keys prefixed "estimates.".
 */
import type { RouteObject } from 'react-router';
import { FileSignature } from 'lucide-react';
import type { NavItem } from '@ias/ui';
import { RequirePermission } from '../../shell/guards';
import { liveLabel } from '../field/navLabel';
import { estimateDictionaries } from './i18n';

export { estimateDictionaries };

export const estimateRoutes: RouteObject[] = [
  {
    element: <RequirePermission permission="estimates.write" />,
    children: [
      {
        path: '/estimates',
        lazy: async () => ({
          Component: (await import('./pages/EstimatesListPage')).EstimatesListPage,
        }),
      },
      {
        path: '/estimates/:id',
        lazy: async () => ({
          Component: (await import('./pages/EstimateBuilderPage')).EstimateBuilderPage,
        }),
      },
      {
        path: '/estimates/:id/sign',
        lazy: async () => ({
          Component: (await import('./pages/SignEstimatePage')).SignEstimatePage,
        }),
      },
    ],
  },
];

export const estimateNav: NavItem[] = [
  liveLabel(
    { id: 'estimates', href: '/estimates', icon: FileSignature },
    'estimates.nav',
    estimateDictionaries,
  ),
];
