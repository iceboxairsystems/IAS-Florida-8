import type { FastifyPluginAsync } from 'fastify';

/**
 * Each feature module exports one of these from modules/<name>/index.ts.
 * - `team`   is mounted at /api/v1/team    (staff; guard every route with requireStaff)
 * - `portal` is mounted at /api/v1/portal  (customers; guard every route with requirePortal)
 * - `public` is mounted at /api/v1         (sign-in, webhooks: no session required)
 */
export interface ApiModule {
  name: string;
  team?: FastifyPluginAsync;
  portal?: FastifyPluginAsync;
  public?: FastifyPluginAsync;
}
