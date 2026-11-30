/**
 * Module: customers
 * Owner: CRM agent: customers, contacts, properties, equipment, registrations, customer history.
 */
import type { ApiModule } from '../types';
import { customersPortalRoutes } from './routes.portal';
import { customersTeamRoutes } from './routes.team';

export const customersModule: ApiModule = {
  name: 'customers',
  team: customersTeamRoutes,
  portal: customersPortalRoutes,
};
