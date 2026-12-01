import { History } from 'lucide-react';
import { EmptyState, ErrorState, SkeletonRow, Timeline } from '@ias/ui';
import { useJobTimeline } from '../api';
import { useFieldT } from '../i18n';

/** What happened on this job, newest first (scheduled, on the way, started, paused…). */
export function ActivityTab({ jobId }: { jobId: string }) {
  const t = useFieldT();
  const timeline = useJobTimeline(jobId);
  if (timeline.isPending) {
    return (
      <div className="flex flex-col gap-2">
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
      </div>
    );
  }
  if (timeline.isError)
    return <ErrorState onRetry={() => void timeline.refetch()} retrying={timeline.isFetching} />;
  const items = [...timeline.data.items].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (!items.length)
    return <EmptyState icon={<History aria-hidden />} title={t('field.activity.none')} />;
  return (
    <Timeline
      highlightLatest
      items={items.map((e) => ({
        id: e.id,
        type: e.type,
        time: e.at,
        actor: e.staffName ?? undefined,
        description: e.note ?? undefined,
      }))}
    />
  );
}
