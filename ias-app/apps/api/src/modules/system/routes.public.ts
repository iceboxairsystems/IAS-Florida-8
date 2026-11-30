/**
 * GET /api/v1/health — for the load balancer and uptime monitoring.
 * Checks the database with a short timeout; 503 when it is unreachable.
 * (GET /health in app.ts stays as a dependency-free liveness check.)
 */
import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import type { HealthDto } from '@ias/shared';

export const DB_HEALTH_TIMEOUT_MS = 3_000;

export const systemPublicRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;

  app.get('/health', async (request, reply) => {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('database health check timed out')), DB_HEALTH_TIMEOUT_MS);
    });
    let database: HealthDto['database'] = 'ok';
    try {
      await Promise.race([db.execute(sql`select 1`), timeout]);
    } catch (err) {
      request.log.error({ err }, 'health check: database unreachable');
      database = 'unreachable';
    } finally {
      clearTimeout(timer);
    }
    const body: HealthDto = { status: database === 'ok' ? 'ok' : 'degraded', database, time: new Date().toISOString() };
    return reply.header('cache-control', 'no-store').status(database === 'ok' ? 200 : 503).send(body);
  });
};
