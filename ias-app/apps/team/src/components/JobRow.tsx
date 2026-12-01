import { Link } from 'react-router';
import { ChevronRight, MapPin, Zap } from 'lucide-react';
import { AvatarGroup, Badge, StatusPill, cn, useFormatters } from '@ias/ui';
import type { JobSummaryDto } from '@ias/shared';
import { useAppT } from '../i18n';
import { techColor } from '../lib/colors';

/** One job in a list: time, number, summary, customer, place, technicians, status. */
export function JobRow({
  job,
  showDate = false,
  hideStatus = false,
  className,
}: {
  job: JobSummaryDto;
  showDate?: boolean;
  /** Inside a list already grouped by status. */
  hideStatus?: boolean;
  className?: string;
}) {
  const t = useAppT();
  const f = useFormatters();
  return (
    <Link
      to={`/jobs/${job.id}`}
      className={cn(
        'group flex min-h-[68px] items-center gap-3 px-4 py-3 transition-colors hover:bg-fg/[0.04] focus-visible:bg-fg/[0.04] sm:gap-4 sm:px-5',
        className,
      )}
    >
      <div className="w-[4.75rem] shrink-0 text-sm tabular-nums sm:w-24">
        {job.window ? (
          <>
            {showDate ? <div className="text-caption text-subtle">{f.date(job.window.start, 'weekday')}</div> : null}
            <div className="font-semibold text-fg">{f.timeRange(job.window.start, job.window.end)}</div>
          </>
        ) : (
          <span className="text-caption text-warning">{t('jobs.noDate')}</span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          {job.emergency ? (
            <Zap aria-label={t('jobs.emergency')} className="size-4 shrink-0 fill-current text-highlight" />
          ) : null}
          <span className="truncate font-semibold">{job.summary}</span>
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-caption text-subtle">
          <span className="shrink-0 font-mono text-micro">{job.displayNumber}</span>
          <span aria-hidden>·</span>
          <span className="truncate">{job.customer.displayName}</span>
          <span aria-hidden className="hidden sm:inline">·</span>
          <span className="hidden min-w-0 items-center gap-1 truncate sm:inline-flex">
            <MapPin aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{job.property.city}</span>
          </span>
        </div>
      </div>
      <div className="hidden shrink-0 md:block">
        {job.technicians.length ? (
          <AvatarGroup
            size="xs"
            max={3}
            people={job.technicians.map((tech) => ({ id: tech.id, name: tech.name, color: techColor(tech.color) }))}
          />
        ) : (
          <Badge tone="warning" size="sm">
            {t('jobs.unassigned')}
          </Badge>
        )}
      </div>
      {hideStatus ? null : (
        <div className="shrink-0">
          <StatusPill kind="job" status={job.status} size="sm" />
        </div>
      )}
      <ChevronRight aria-hidden className="hidden size-4 shrink-0 text-subtle transition-transform group-hover:translate-x-0.5 sm:block" />
    </Link>
  );
}
