/**
 * Module: pricebook
 * Owner: money agent: price list.
 */
import type { ApiModule } from '../types';
import { pricebookTeamRoutes } from './routes.team';

export const pricebookModule: ApiModule = {
  name: 'pricebook',
  team: pricebookTeamRoutes,
};
