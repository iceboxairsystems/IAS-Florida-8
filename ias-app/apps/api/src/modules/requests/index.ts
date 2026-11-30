/**
 * Module: requests
 * Owner: CRM agent: visit requests from the client app.
 */
import type { ApiModule } from '../types';
import { requestsPortalRoutes } from './routes.portal';
import { requestsTeamRoutes } from './routes.team';

export const requestsModule: ApiModule = {
  name: 'requests',
  team: requestsTeamRoutes,
  portal: requestsPortalRoutes,
};
