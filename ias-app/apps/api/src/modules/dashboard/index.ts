/**
 * Module: dashboard
 * Owner: scheduling agent: office and technician home screens.
 */
import type { ApiModule } from '../types';
import { dashboardTeamRoutes } from './routes.team';

export const dashboardModule: ApiModule = {
  name: 'dashboard',
  team: dashboardTeamRoutes,
};
