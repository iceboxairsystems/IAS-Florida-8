/**
 * Module: reports
 * Owner: money agent: reports and exports.
 */
import type { ApiModule } from '../types';
import { reportsTeamRoutes } from './routes.team';

export const reportsModule: ApiModule = {
  name: 'reports',
  team: reportsTeamRoutes,
};
