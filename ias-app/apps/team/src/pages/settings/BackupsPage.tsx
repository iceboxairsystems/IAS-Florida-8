import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CircleAlert, DatabaseBackup, Loader2, Play, ShieldAlert } from 'lucide-react';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton, useFormatters, useToast } from '@ias/ui';
import type { BackupListDto, BackupRequestDto } from '@ias/shared';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { usePageTitle } from '../../lib/title';
import { useAppT } from '../../i18n';
import { SettingsNav } from './SettingsNav';

/**
 * Raw API error → something the owner can act on. Server-side messages name environment
 * variables ("BACKUP_ENCRYPTION_KEY is missing"), which mean nothing to a business user.
 */
export function backupErrorKey(error: string | null): 'backups.errorNotConfigured' | null {
  if (!error) return null;
  return /not configured|BACKUP_ENCRYPTION_KEY|BACKUP_S3_BUCKET|SUPABASE_BACKUPS_BUCKET/i.test(error) ? 'backups.errorNotConfigured' : null;
}

/** Human file size: 1536 → "1.5 KB". */
export function formatBytes(bytes: number | null, locale = 'en-US'): string {
  if (bytes == null) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: unit ? 1 : 0 }).format(value)} ${units[unit]}`;
}

export function BackupsPage() {
  const t = useAppT();
  const f = useFormatters();
  const toast = useToast();
  const qc = useQueryClient();
  usePageTitle(t('settings.tab.backups'));
  const backups = useQuery({
    queryKey: ['backups'],
    queryFn: () => api.get<BackupListDto>('/team/system/backups'),
    refetchInterval: (q) => (q.state.data?.pendingRequestAt || q.state.data?.items.some((b) => b.ok === null) ? 5000 : false),
  });
  const run = useMutation({
    mutationFn: () => api.post<BackupRequestDto>('/team/system/backups/run'),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['backups'] }),
  });
  const data = backups.data;

  return (
    <>
      <PageHeader
        title={t('nav.settings')}
        subtitle={t('backups.subtitle')}
        actions={
          <Button
            iconLeft={<Play aria-hidden />}
            loading={run.isPending}
            disabled={!data?.configured || Boolean(data?.pendingRequestAt)}
            onClick={() =>
              run.mutate(undefined, {
                onSuccess: () => toast.success(t('backups.requested')),
                onError: (err) => toast.error(errorMessage(err, t('common.errorRetry'))),
              })
            }
          >
            {t('backups.runNow')}
          </Button>
        }
      >
        <SettingsNav />
      </PageHeader>
      {backups.isError && !data ? (
        <ErrorState onRetry={() => void backups.refetch()} />
      ) : !data ? (
        <Skeleton className="h-80 w-full rounded-xl" />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
          {!data.configured ? (
            <Card padding="lg" className="border-warning/30">
              <div className="flex items-start gap-3 text-warning">
                <ShieldAlert aria-hidden className="mt-0.5 size-6 shrink-0" />
                <div>
                  <div className="font-semibold">{t('backups.notConfigured')}</div>
                  <p className="text-sm">{t('backups.notConfiguredBody')}</p>
                </div>
              </div>
            </Card>
          ) : null}
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-3">
            <Card padding="md">
              <div className="text-caption text-subtle">{t('backups.lastSuccess')}</div>
              <div className="mt-1 font-display text-xl">{data.lastSuccessAt ? f.relative(data.lastSuccessAt) : t('common.never')}</div>
              {data.lastSuccessAt ? <div className="text-caption text-subtle">{f.dateTime(data.lastSuccessAt)}</div> : null}
            </Card>
            <Card padding="md">
              <div className="text-caption text-subtle">{t('backups.retention')}</div>
              <div className="mt-1 font-display text-xl">{t('backups.days', { count: data.retentionDays })}</div>
            </Card>
            <Card padding="md">
              <div className="text-caption text-subtle">{t('backups.pending')}</div>
              <div className="mt-1 flex items-center gap-2 font-display text-xl">
                {data.pendingRequestAt ? (
                  <>
                    <Loader2 aria-hidden className="size-5 animate-spin text-primary" />
                    {t('backups.waiting')}
                  </>
                ) : (
                  t('common.none')
                )}
              </div>
            </Card>
          </div>
          <Card padding="none">
            <div className="p-5 pb-3">
              <CardHeader className="mb-0" title={t('backups.history')} description={t('backups.historyHint')} />
            </div>
            {data.items.length ? (
              <ul className="divide-y divide-border">
                {data.items.map((b) => (
                  <li key={b.id} className="flex min-w-0 flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center">
                    <span
                      className={`grid size-10 shrink-0 place-items-center rounded-[12px] ${
                        b.ok === null ? 'bg-primary/12 text-primary' : b.ok ? 'bg-success/12 text-success' : 'bg-danger/12 text-danger'
                      }`}
                    >
                      {b.ok === null ? <Loader2 aria-hidden className="size-5 animate-spin" /> : b.ok ? <CheckCircle2 aria-hidden className="size-5" /> : <CircleAlert aria-hidden className="size-5" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold tabular-nums">{f.dateTime(b.startedAt)}</div>
                      {/* The file name truncates; an error wraps (break-all for paths and hosts without spaces) so the row never widens the page. */}
                      {b.storageKey ? (
                        <div className="truncate font-mono text-micro text-subtle">{b.storageKey}</div>
                      ) : b.error ? (
                        <div className="text-caption break-all text-muted">{(() => { const key = backupErrorKey(b.error); return key ? t(key) : b.error; })()}</div>
                      ) : (
                        <div className="text-micro text-subtle">—</div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge size="sm">{t(`backups.trigger.${b.trigger === 'manual' || b.trigger === 'cli' ? b.trigger : 'schedule'}`)}</Badge>
                      <span className="text-sm text-muted tabular-nums">{formatBytes(b.byteSize, f.locale)}</span>
                      {b.ok === false ? <Badge size="sm" tone="danger">{t('backups.failed')}</Badge> : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="px-5 pb-5">
                <EmptyState size="sm" icon={DatabaseBackup} title={t('backups.empty')} />
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
