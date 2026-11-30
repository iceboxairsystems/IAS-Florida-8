/**
 * Module: payments
 * Owner: payments agent: Stripe payments, saved cards/bank, autopay, webhooks.
 */
import type { FastifyPluginAsync } from 'fastify';
import type { ApiModule } from '../types';
import { setClientAppUrl } from './messages';
import { paymentsPortalRoutes } from './routes.portal';
import { paymentsPublicRoutes } from './routes.public';
import { paymentsTeamRoutes } from './routes.team';

const withLinks =
  (plugin: FastifyPluginAsync): FastifyPluginAsync =>
  async (app, opts) => {
    setClientAppUrl(app.deps.config.PUBLIC_CLIENT_APP_URL);
    await plugin(app, opts);
  };

export const paymentsModule: ApiModule = {
  name: 'payments',
  team: withLinks(paymentsTeamRoutes),
  portal: withLinks(paymentsPortalRoutes),
  public: withLinks(paymentsPublicRoutes),
};
