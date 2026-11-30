/**
 * Module: estimates
 * Owner: money agent: estimates with options, signature, sealed copy.
 */
import type { ApiModule } from '../types';
import { setClientAppUrl } from './links';
import { estimatesPortalRoutes } from './routes.portal';
import { estimatesTeamRoutes } from './routes.team';

export const estimatesModule: ApiModule = {
  name: 'estimates',
  team: async (app) => {
    setClientAppUrl(app.deps.config.PUBLIC_CLIENT_APP_URL);
    await app.register(estimatesTeamRoutes);
  },
  portal: estimatesPortalRoutes,
};
