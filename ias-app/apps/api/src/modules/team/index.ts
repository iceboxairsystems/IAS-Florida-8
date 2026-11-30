/**
 * Module: team
 * Owner: security agent: staff accounts, invites, roles, 2FA reset, own profile.
 * Routes: see routes.team.ts (mounted at /api/v1/team).
 */
import type { ApiModule } from '../types';
import { teamRoutes } from './routes.team';

export const teamModule: ApiModule = {
  name: 'team',
  team: teamRoutes,
};
