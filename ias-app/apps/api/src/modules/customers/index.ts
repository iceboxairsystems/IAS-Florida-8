/**
 * Module: customers
 * Owner: CRM agent: customers, contacts, properties, equipment, registrations, customer history.
 */
import { setQrBaseUrl } from '../../lib/qr';
import type { ApiModule } from '../types';
import { customersPortalRoutes } from './routes.portal';
import { customersTeamRoutes } from './routes.team';

export const customersModule: ApiModule = {
  name: 'customers',
  team: async (app) => {
    // Equipment DTOs (also the jobs module's) carry the sticker link.
    setQrBaseUrl(app.deps.config.PUBLIC_CLIENT_APP_URL);
    await app.register(customersTeamRoutes);
  },
  portal: customersPortalRoutes,
};
