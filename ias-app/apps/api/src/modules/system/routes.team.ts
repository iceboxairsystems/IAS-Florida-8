/**
 * Owner operations:
 *   GET  /team/system/backups      backups.manage  latest backups and whether backups are configured
 *   POST /team/system/backups/run  backups.manage  asks the worker to back up now (202; runs within seconds)
 *   GET  /team/system/status       audit.view      scheduled tasks and message queue health
 */
import type { FastifyPluginAsync } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import type { BackupListDto, BackupRequestDto, SystemStatusDto } from '@ias/shared';
import { backupRuns, scheduledTaskRuns } from '../../db/schema';
import { isBackupConfigured, listBackupRuns } from '../../jobs/backup';
import { outboxStats } from '../../jobs/outbox';
import { getTaskRun, requestTaskRun } from '../../jobs/scheduler';
import { TASK_NAMES } from '../../jobs/tasks';
import { audit } from '../../lib/audit';
import { conflict } from '../../lib/errors';
import { requireStaff } from '../../plugins/auth';
import { toBackupRunDto, toScheduledTaskDto } from './dto';

export const systemTeamRoutes: FastifyPluginAsync = async (app) => {
  const { db, config } = app.deps;

  app.get('/system/backups', { preHandler: requireStaff('backups.manage') }, async (): Promise<BackupListDto> => {
    const rows = await listBackupRuns(db, 30);
    const [lastOk] = await db
      .select({ at: backupRuns.finishedAt })
      .from(backupRuns)
      .where(eq(backupRuns.ok, true))
      .orderBy(desc(backupRuns.finishedAt))
      .limit(1);
    const task = await getTaskRun(db, TASK_NAMES.backup);
    return {
      items: rows.map(toBackupRunDto),
      configured: isBackupConfigured(config),
      retentionDays: config.BACKUP_RETENTION_DAYS,
      lastSuccessAt: lastOk?.at?.toISOString() ?? null,
      pendingRequestAt: task?.requestedAt?.toISOString() ?? null,
    };
  });

  app.post(
    '/system/backups/run',
    { preHandler: requireStaff('backups.manage'), config: { rateLimit: { max: 5, timeWindow: '1 hour' } } },
    async (request, reply) => {
      if (!isBackupConfigured(config)) throw conflict('Backups are not set up yet. See docs/OPERATIONS.md.');
      const at = new Date();
      await requestTaskRun(db, TASK_NAMES.backup, at);
      await audit(db, request, { action: 'backup.requested', entityType: 'backup' });
      const body: BackupRequestDto = { requestedAt: at.toISOString() };
      return reply.status(202).send(body);
    },
  );

  app.get('/system/status', { preHandler: requireStaff('audit.view') }, async (): Promise<SystemStatusDto> => {
    const tasks = await db.select().from(scheduledTaskRuns).orderBy(scheduledTaskRuns.name);
    return { tasks: tasks.map(toScheduledTaskDto), outbox: await outboxStats(db) };
  });
};
