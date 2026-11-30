import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from './config';
import type { Database } from './db/client';
import type { Storage } from './lib/storage';

/**
 * Shared services available to every route as `request.server.deps`
 * (or `app.deps` inside a plugin).
 */
export interface AppDeps {
  config: AppConfig;
  db: Database;
  log: FastifyBaseLogger;
  storage: Storage;
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: AppDeps;
  }
}
