/**
 * Module: customers
 * Owner: CRM agent: customers, contacts, properties, equipment, registrations, customer history.
 */
import { setQrBaseUrl, setTeamQrBaseUrl } from '../../lib/qr';
import type { ApiModule } from '../types';
import { customersPortalRoutes } from './routes.portal';
import { customersPublicRoutes } from './routes.public';
import { customersTeamRoutes } from './routes.team';

export const customersModule: ApiModule = {
  name: 'customers',
  public: async (app) => {
    // Sticker links: the customer app page (printed in the QR) and the team app page ("Open in IAS Team").
    setQrBaseUrl(app.deps.config.PUBLIC_CLIENT_APP_URL);
    setTeamQrBaseUrl(app.deps.config.PUBLIC_TEAM_APP_URL);
    await app.register(customersPublicRoutes);
  },
  team: async (app) => {
    // Equipment DTOs (also the jobs module's) carry the sticker link.
    setQrBaseUrl(app.deps.config.PUBLIC_CLIENT_APP_URL);
    setTeamQrBaseUrl(app.deps.config.PUBLIC_TEAM_APP_URL);
    await app.register(customersTeamRoutes);
  },
  portal: customersPortalRoutes,
};
