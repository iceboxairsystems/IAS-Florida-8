/**
 * Technician (field) area of IAS Team.
 * Owner: technician-app agent. The shell (owned by the office-app agent)
 * imports exactly these exports:
 *
 * - `fieldRoutes`: React Router route objects mounted under the authenticated
 *   layout (paths are absolute, e.g. "/field", "/field/jobs/:id").
 * - `fieldNav`: navigation entries shown to technicians.
 * - `fieldDictionaries`: { en, es } strings, keys prefixed "field.".
 */
import type { RouteObject } from 'react-router';
import { FileSignature, Sun } from 'lucide-react';
import type { NavItem } from '@ias/ui';
import { RequirePermission } from '../../shell/guards';
import { estimateDictionaries } from '../estimates/i18n';
import { fieldDictionaries } from './i18n';
import { liveLabel } from './navLabel';

export { fieldDictionaries };

const page = (
  load: () => Promise<{ Component: React.ComponentType }>,
): Pick<RouteObject, 'lazy'> => ({ lazy: load });

export const fieldRoutes: RouteObject[] = [
  {
    element: <RequirePermission permission="jobs.work" />,
    children: [
      {
        path: '/field',
        ...page(async () => ({ Component: (await import('./pages/MyDayPage')).MyDayPage })),
      },
      {
        path: '/field/jobs/:id',
        ...page(async () => ({ Component: (await import('./pages/JobPage')).JobPage })),
      },
      {
        path: '/field/jobs/:id/inspect',
        ...page(async () => ({
          Component: (await import('./pages/InspectionPage')).InspectionPage,
        })),
      },
    ],
  },
];

export const fieldNav: NavItem[] = [
  liveLabel(
    { id: 'field', href: '/field', icon: Sun, tab: true },
    'field.nav.myDay',
    fieldDictionaries,
  ),
  liveLabel(
    { id: 'estimates', href: '/estimates', icon: FileSignature, tab: true },
    'estimates.nav',
    estimateDictionaries,
  ),
];
