/**
 * Module: notifications
 * Owner: notifications agent: templates, outbox, SMS/email/push.
 *
 * Other modules only use `notify()` from ./service (inside their transaction).
 * The worker sends the outbox (src/jobs/outbox.ts).
 */
import type { ApiModule } from '../types';
import { notificationsPortalRoutes } from './routes.portal';
import { notificationsPublicRoutes } from './routes.public';
import { notificationsTeamRoutes } from './routes.team';

export const notificationsModule: ApiModule = {
  name: 'notifications',
  team: notificationsTeamRoutes,
  portal: notificationsPortalRoutes,
  public: notificationsPublicRoutes,
};
