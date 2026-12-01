/**
 * Module: settings
 * Owner: notifications agent: business settings (fees, tax, hours, time zone...).
 * Other modules read them with getSettings(db) from src/lib/settings.ts.
 */
import type { ApiModule } from '../types';
import { settingsPublicRoutes } from './routes.public';
import { settingsTeamRoutes } from './routes.team';

export const settingsModule: ApiModule = {
  name: 'settings',
  team: settingsTeamRoutes,
  public: settingsPublicRoutes,
};
