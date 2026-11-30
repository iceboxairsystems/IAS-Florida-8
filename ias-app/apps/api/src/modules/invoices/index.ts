/**
 * Module: invoices
 * Owner: money agent: invoices from approved work, PDFs.
 */
import type { ApiModule } from '../types';
import { invoicesPortalRoutes } from './routes.portal';
import { invoicesTeamRoutes } from './routes.team';

export const invoicesModule: ApiModule = {
  name: 'invoices',
  team: invoicesTeamRoutes,
  portal: invoicesPortalRoutes,
};
