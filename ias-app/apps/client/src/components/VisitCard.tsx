import { Link } from 'react-router';
import { ArrowRight, Clock, MapPin, Zap } from 'lucide-react';
import type { JobStatus, PortalVisitDto } from '@ias/shared';
import { Avatar, AvatarGroup, Badge, StatusPill, addressToString, cn, useFormatters } from '@ias/ui';
import { VISIT_STAGES, firstName, isLiveStatus, joinNames, visitStageIndex } from '../lib/visits';
import { useAppT } from '../i18n';

/** Booked → On the way → Working → Done, with the live step glowing. */
export function VisitProgress({ status, className }: { status: JobStatus; className?: string }) {
  const t = useAppT();
  const current = visitStageIndex(status);
  if (current < 0) return null;
  const live = isLiveStatus(status);
  return (
    <ol aria-label={t('visits.progress')} className={cn('grid grid-cols-4 gap-1.5', className)}>
      {VISIT_STAGES.map((stage, index) => {
        const done = index < current || (status === 'completed' && index === current);
        const active = index === current && status !== 'completed';
        return (
          <li key={stage} className="flex min-w-0 flex-col gap-1.5" aria-current={active ? 'step' : undefined}>
            <span
              aria-hidden
              className={cn(
                'relative h-1.5 overflow-hidden rounded-full',
                done ? 'bg-primary' : active ? 'bg-accent/25' : 'bg-fg/10',
              )}
            >
              {active ? (
                <span className={cn('absolute inset-y-0 left-0 rounded-full bg-accent', live ? 'w-2/3 animate-pulse' : 'w-1/3')} />
              ) : null}
            </span>
            <span
              className={cn(
                'truncate text-[0.6875rem] font-semibold tracking-wide uppercase',
                active ? 'text-accent' : done ? 'text-primary' : 'text-subtle',
              )}
            >
              {t(`visits.stage.${stage}`)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Who is coming, phrased for the current status. */
export function technicianLine(visit: Pick<PortalVisitDto, 'status' | 'technicians'>, t: ReturnType<typeof useAppT>): string {
  const names = joinNames(
    visit.technicians.map((tech) => firstName(tech.firstName)),
    t('common.and'),
  );
  if (!names) return t('visits.tech.pending');
  if (visit.status === 'en_route') return t('visits.tech.onTheWay', { name: names });
  if (visit.status === 'in_progress') return t('visits.tech.working', { name: names });
  return t('visits.tech.one', { name: names });
}

/** A visit at a glance: status, window, technician, address and progress. */
export function VisitCard({ visit, emphasis = false, className }: { visit: PortalVisitDto; emphasis?: boolean; className?: string }) {
  const t = useAppT();
  const f = useFormatters();
  const live = isLiveStatus(visit.status);
  const finished = visit.status === 'completed' || visit.status === 'canceled';

  return (
    <Link
      to={`/visits/${visit.id}`}
      className={cn(
        'group relative block overflow-hidden rounded-xl border p-4 text-left transition-[transform,border-color,box-shadow] duration-300 ease-out-expo hover:-translate-y-0.5 sm:p-5',
        emphasis ? 'glass gradient-border shadow-card' : 'border-border bg-surface-1 shadow-card hover:border-primary/40',
        live && 'shadow-[0_0_0_1px_rgb(251_146_60/0.35),0_20px_50px_-24px_rgb(251_146_60/0.55)]',
        className,
      )}
    >
      {live ? <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 size-56 rounded-full bg-accent/14 blur-3xl" /> : null}
      <div className="relative flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill kind="job" status={visit.status} />
          {visit.emergency ? (
            <Badge tone="danger" icon={Zap} size="sm">
              {t('visits.emergencyBadge')}
            </Badge>
          ) : null}
          <span className="ml-auto font-mono text-[0.6875rem] tracking-[0.12em] text-subtle">{visit.displayNumber}</span>
        </div>

        <div>
          <h3 className={cn('font-display font-normal text-fg', emphasis ? 'text-[1.5rem] leading-tight' : 'text-[1.1875rem] leading-snug')}>
            {visit.summary || t(`jobType.${visit.type}`)}
          </h3>
          <p className="mt-1 text-sm text-muted">{t(`jobType.${visit.type}`)}</p>
        </div>

        <dl className="flex flex-col gap-2 text-[0.9375rem]">
          <div className="flex items-start gap-2.5">
            <dt className="sr-only">{t('visits.window')}</dt>
            <Clock aria-hidden className="mt-0.5 size-4.5 shrink-0 text-primary" />
            <dd className="font-semibold text-fg">
              {visit.status === 'completed' && visit.completedAt
                ? t('visits.completedOn', { date: f.date(visit.completedAt, 'medium') })
                : visit.status === 'canceled' && visit.canceledAt
                  ? t('visits.canceledOn', { date: f.date(visit.canceledAt, 'medium') })
                  : visit.window
                    ? f.window(visit.window.start, visit.window.end)
                    : t('visits.noWindow')}
            </dd>
          </div>
          <div className="flex items-start gap-2.5">
            <dt className="sr-only">{t('visit.where')}</dt>
            <MapPin aria-hidden className="mt-0.5 size-4.5 shrink-0 text-subtle" />
            <dd className="min-w-0 truncate text-muted">{addressToString(visit.property)}</dd>
          </div>
        </dl>

        {!finished ? (
          <div className="flex items-center gap-3 rounded-lg bg-fg/[0.04] px-3 py-2.5">
            {visit.technicians.length ? (
              visit.technicians.length === 1 ? (
                <Avatar name={visit.technicians[0]!.firstName} size="sm" status={live ? 'online' : undefined} />
              ) : (
                <AvatarGroup size="sm" people={visit.technicians.map((tech) => ({ name: tech.firstName }))} />
              )
            ) : null}
            <span className={cn('text-sm font-semibold', live ? 'text-accent' : 'text-fg')}>{technicianLine(visit, t)}</span>
          </div>
        ) : null}

        {!finished ? <VisitProgress status={visit.status} /> : null}

        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
          {t('visits.open')}
          <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-0.5" />
        </span>
      </div>
    </Link>
  );
}
