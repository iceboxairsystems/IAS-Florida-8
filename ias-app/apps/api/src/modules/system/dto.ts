/** Response mappers for operations screens (owner). */
import type { BackupRunDto, ScheduledTaskDto } from '@ias/shared';
import type { backupRuns, scheduledTaskRuns } from '../../db/schema';

export function toBackupRunDto(row: typeof backupRuns.$inferSelect): BackupRunDto {
  return {
    id: row.id,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    ok: row.ok,
    storageKey: row.storageKey,
    byteSize: row.byteSize,
    sha256: row.sha256,
    trigger: row.trigger,
    error: row.error,
  };
}

export function toScheduledTaskDto(row: typeof scheduledTaskRuns.$inferSelect): ScheduledTaskDto {
  return {
    name: row.name,
    lastStartedAt: row.lastStartedAt?.toISOString() ?? null,
    lastFinishedAt: row.lastFinishedAt?.toISOString() ?? null,
    lastOk: row.lastOk,
    lastError: row.lastError,
    lastResult: row.lastResult,
  };
}
