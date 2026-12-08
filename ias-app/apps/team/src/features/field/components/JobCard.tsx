import { Link } from 'react-router';
import { ChevronRight, Clock, Snowflake, Zap } from 'lucide-react';
import type { JobSummaryDto, MembershipPlan } from '@ias/shared';
import { AddressLink, Badge, cn, useFormatters } from '@ias/ui';
import { AnimatedStatusPill } from '../../../components/AnimatedStatusPill';
import { useFieldT } from '../i18n';
import { isPaused } from '../jobState';

export interface JobCardProps {
  job: JobSummaryDto;
  /** Active membership plan of the customer (from the job details), if any. */
  member?: MembershipPlan | null;
  className?: string;
}

/** Start time in two parts so it reads at a glance: "10:30" + "AM". */
export function splitTime(formatted: string): { time: string; period: string } {
  const match = /^(.*?)[\s\u202f]*([ap]\.?\s?m\.?|AM|PM)$/i.exec(formatted.trim());
  return match ? { time: match[1]!, period: match[2]! } : { time: formatted, period: '' };
}

export function JobBadges({
  job,
  member,
  size = 'sm',
}: {
  job: Pick<JobSummaryDto, 'emergency' | 'status'> & { paused?: boolean; pausedAt?: string | null };
  member?: MembershipPlan | null;
  size?: 'sm' | 'md';
}) {
  const t = useFieldT();
  return (
    <>
      {job.emergency ? (
        <Badge tone="danger" variant="solid" size={size} icon={<Zap aria-hidden />}>
          {t('field.badge.emergency')}
        </Badge>
      ) : null}
      {isPaused(job) ? (
        <Badge tone="warning" size={size} dot>
          {t('field.badge.paused')}
        </Badge>
      ) : null}
      {member ? (
        <Badge
          tone={member === 'glacier' ? 'warning' : 'primary'}
          size={size}
          icon={<Snowflake aria-hidden />}
        >
          {t(`membership.${member}`)}
        </Badge>
      ) : null}
    </>
  );
}

/** One job in "My day": arrival window, customer, address (opens maps), type and status. */
export function JobCard({ job, member, className }: JobCardProps) {
  const t = useFieldT();
  const f = useFormatters();
  const done = job.status === 'completed' || job.status === 'canceled';
  const start = job.window ? splitTime(f.time(job.window.start)) : null;

  return (
    <article
      className={cn(
        'group relative flex gap-3.5 rounded-xl border border-border bg-surface-1 p-3.5 shadow-card transition-[border-color,transform] duration-200 ease-out-expo hover:border-primary/45 sm:gap-4 sm:p-4',
        done && 'opacity-75',
        className,
      )}
    >
      <div
        className={cn(
          'flex w-[4.25rem] shrink-0 flex-col items-center justify-center rounded-lg border px-1 py-2 text-center',
          job.status === 'in_progress'
            ? 'border-accent/40 bg-accent/10'
            : job.status === 'en_route'
              ? 'border-violet/40 bg-violet/10'
              : 'border-border bg-surface-2',
        )}
      >
        {start ? (
          <>
            <span className="font-display text-[1.375rem] leading-none font-medium tracking-tight tabular-nums">
              {start.time}
            </span>
            <span className="mt-1 text-[0.6875rem] font-bold tracking-wide text-subtle uppercase">
              {start.period}
            </span>
          </>
        ) : (
          <Clock aria-hidden className="size-5 text-subtle" />
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-start justify-between gap-2">
          <h3 className="min-w-0 flex-1 font-sans text-base leading-snug font-bold tracking-normal text-fg">
            <Link
              to={`/field/jobs/${job.id}`}
              className="outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-focus"
            >
              <span className="line-clamp-2">{job.customer.displayName}</span>
            </Link>
          </h3>
        </div>
        <p className="line-clamp-1 text-sm text-muted">
          <span className="font-medium text-fg/90">{t(`field.type.${job.type}`)}</span>
          <span aria-hidden> · </span>
          {job.summary}
        </p>
        <div className="relative z-[1] -my-1 min-w-0 self-start text-sm">
          <AddressLink address={job.property} className="min-h-9 py-1" />
        </div>
        <div className="flex flex-wrap items-center gap-1.5 empty:hidden">
          <AnimatedStatusPill kind="job" status={job.status} size="sm" />
          {job.window ? (
            <span className="inline-flex items-center gap-1 text-caption text-subtle tabular-nums">
              <Clock aria-hidden className="size-3.5" />
              {f.timeRange(job.window.start, job.window.end)}
            </span>
          ) : null}
          <JobBadges job={job} member={member} />
          <span className="text-caption text-subtle">{job.displayNumber}</span>
        </div>
      </div>
      <ChevronRight
        aria-hidden
        className="mt-1 size-5 shrink-0 self-center text-subtle transition-transform group-hover:translate-x-0.5"
      />
    </article>
  );
}
