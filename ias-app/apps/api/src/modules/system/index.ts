/**
 * Module: system
 * Owner: notifications agent: health check, backups, scheduled-task status.
 */
import type { ApiModule } from '../types';
import { systemPublicRoutes } from './routes.public';
import { systemTeamRoutes } from './routes.team';

export const systemModule: ApiModule = {
  name: 'system',
  team: systemTeamRoutes,
  public: systemPublicRoutes,
};
