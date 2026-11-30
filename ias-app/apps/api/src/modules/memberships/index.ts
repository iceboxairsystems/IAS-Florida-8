/**
 * Module: memberships
 * Owner: payments agent: Deep Freeze and Glacier memberships.
 */
import type { ApiModule } from '../types';
import { setClientAppUrl } from '../payments/messages';
import { membershipsPortalRoutes } from './routes.portal';
import { membershipsTeamRoutes } from './routes.team';

export const membershipsModule: ApiModule = {
  name: 'memberships',
  team: async (app, opts) => {
    setClientAppUrl(app.deps.config.PUBLIC_CLIENT_APP_URL);
    await membershipsTeamRoutes(app, opts);
  },
  portal: membershipsPortalRoutes,
};
