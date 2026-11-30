/**
 * Module: jobs
 * Owner: scheduling agent: jobs, calendar, assignments, technician workflow, findings, photos.
 */
import type { ApiModule } from '../types';
import { jobsPortalRoutes } from './routes.portal';
import { jobsTeamRoutes } from './routes.team';

export const jobsModule: ApiModule = {
  name: 'jobs',
  team: jobsTeamRoutes,
  portal: jobsPortalRoutes,
};
