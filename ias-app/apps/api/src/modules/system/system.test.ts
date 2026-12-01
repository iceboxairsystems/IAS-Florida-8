import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { auditLog, backupRuns, scheduledTaskRuns } from '../../db/schema';
import { notify } from '../notifications/service';

let t: TestContext;
beforeAll(async () => {
  t = await setupTestApp({ BACKUP_ENCRYPTION_KEY: randomBytes(32).toString('base64') });
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

describe('GET /api/v1/health', () => {
  it('reports the database as reachable', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', database: 'ok' });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('answers 503 when the database is unreachable', async () => {
    const down = await setupTestApp({ DATABASE_URL: 'postgres://ias:ias_dev_password@127.0.0.1:1/ias' });
    try {
      const res = await down.app.inject({ method: 'GET', url: '/api/v1/health' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ status: 'degraded', database: 'unreachable' });
      // The plain liveness check doesn't depend on the database.
      expect((await down.app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    } finally {
      await down.close();
    }
  });
});

describe('backups (owner)', () => {
  it('lists backup runs and the last success', async () => {
    const owner = await t.staff('owner');
    await t.db.insert(backupRuns).values([
      { startedAt: new Date('2026-11-30T08:00:00Z'), finishedAt: new Date('2026-11-30T08:01:00Z'), ok: true, storageKey: 'backups/a', byteSize: 1234, sha256: 'ab' },
      { startedAt: new Date('2026-12-01T08:00:00Z'), finishedAt: new Date('2026-12-01T08:00:10Z'), ok: false, error: 'pg_dump failed' },
    ]);
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/team/system/backups', headers: owner.headers });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ configured: true, retentionDays: 35, lastSuccessAt: '2026-11-30T08:01:00.000Z', pendingRequestAt: null });
    expect(body.items.map((i: { ok: boolean }) => i.ok)).toEqual([false, true]);
    expect(body.items[1]).toMatchObject({ storageKey: 'backups/a', byteSize: 1234, trigger: 'schedule' });
  });

  it('asks the worker to back up now', async () => {
    const owner = await t.staff('owner');
    const res = await t.app.inject({ method: 'POST', url: '/api/v1/team/system/backups/run', headers: owner.headers });
    expect(res.statusCode).toBe(202);
    const [task] = await t.db.select().from(scheduledTaskRuns);
    expect(task).toMatchObject({ name: 'backup' });
    expect(task!.requestedAt!.toISOString()).toBe(res.json().requestedAt);
    expect((await t.db.select().from(auditLog)).map((a) => a.action)).toContain('backup.requested');
    const list = await t.app.inject({ method: 'GET', url: '/api/v1/team/system/backups', headers: owner.headers });
    expect(list.json().pendingRequestAt).toBe(res.json().requestedAt);
  });

  it('refuses to queue a backup when backups are not configured', async () => {
    const bare = await setupTestApp();
    try {
      const owner = await bare.staff('owner');
      const res = await bare.app.inject({ method: 'POST', url: '/api/v1/team/system/backups/run', headers: owner.headers });
      expect(res.statusCode).toBe(409);
      const list = await bare.app.inject({ method: 'GET', url: '/api/v1/team/system/backups', headers: owner.headers });
      expect(list.json().configured).toBe(false);
    } finally {
      await bare.close();
    }
  });

  it('is owner-only', async () => {
    const dispatcher = await t.staff('dispatcher');
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/team/system/backups', headers: dispatcher.headers })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/team/system/backups/run', headers: dispatcher.headers })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/team/system/backups' })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/team/system/status', headers: dispatcher.headers })).statusCode).toBe(403);
  });
});

describe('GET /team/system/status', () => {
  it('shows scheduled tasks and the message queue', async () => {
    const owner = await t.staff('owner');
    await t.db.insert(scheduledTaskRuns).values({ name: 'outbox', lastStartedAt: new Date(), lastFinishedAt: new Date(), lastOk: true, lastResult: 'sent 2' });
    const c = await t.customer({ smsConsent: true });
    await notify(t.db, { key: 'job_completed', customerId: c.id, vars: {} });
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/team/system/status', headers: owner.headers });
    expect(res.statusCode).toBe(200);
    expect(res.json().tasks[0]).toMatchObject({ name: 'outbox', lastOk: true, lastResult: 'sent 2' });
    expect(res.json().outbox).toEqual({ queued: 2, sending: 0, failedLast24h: 0, sentLast24h: 0 });
  });
});
