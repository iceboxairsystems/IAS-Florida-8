import { Link } from 'react-router';
import { motion } from 'motion/react';
import { ArrowRight, Check, Clock, MapPin, Zap } from 'lucide-react';
import type { JobStatus, PortalVisitDto } from '@ias/shared';
import { Avatar, AvatarGroup, Badge, StatusPill, addressToString, cn, useFormatters } from '@ias/ui';
import { EASE_OUT, useReduceMotion } from '../lib/motion';
import { VISIT_STAGES, firstName, isLiveStatus, joinNames, visitStageIndex } from '../lib/visits';
import { useAppT } from '../i18n';

/**
 * Booked → On the way → Working → Done as dots joined by lines. Lines fill in
 * one after another on first paint; the live step pulses and the line ahead of
 * it flows while the technician is on the move.
 */
export function VisitProgress({ status, className }: { status: JobStatus; className?: string }) {
  const t = useAppT();
  const reduce = useReduceMotion();
  const current = visitStageIndex(status);
  if (current < 0) return null;
  const live = isLiveStatus(status);
  const completed = status === 'completed';
  return (
    <ol aria-label={t('visits.progress')} className={cn('grid grid-cols-4 gap-x-1', className)}>
      {VISIT_STAGES.map((stage, index) => {
        const done = index < current || (completed && index === current);
        const active = index === current && !completed;
        const last = index === VISIT_STAGES.length - 1;
        const lineDone = index < current;
        const lineLive = live && index === current;
        return (
          <li key={stage} className="flex min-w-0 flex-col gap-2" aria-current={active ? 'step' : undefined}>
            <div className="flex items-center">
              <span
                aria-hidden
                className={cn(
                  'relative grid size-3.5 shrink-0 place-items-center rounded-full border-2 transition-colors duration-300',
                  done ? 'border-primary bg-primary' : active ? 'border-highlight bg-highlight' : 'border-border-strong/60 bg-surface-1',
                )}
              >
                {active && live ? <span className="absolute inset-0 animate-pulse-dot rounded-full text-highlight" /> : null}
                {done ? <Check className="size-2 text-primary-fg" strokeWidth={4.5} /> : null}
              </span>
              {!last ? (
                <span aria-hidden className="relative mx-1 h-1 flex-1 overflow-hidden rounded-full bg-fg/10">
                  {lineDone ? (
                    <motion.span
                      className="absolute inset-y-0 left-0 w-full rounded-full bg-primary"
                      style={{ originX: 0 }}
                      initial={reduce ? false : { scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: 0.5, ease: EASE_OUT, delay: 0.15 + index * 0.14 }}
                    />
                  ) : null}
                  {lineLive ? (
                    <motion.span
                      className="progress-live absolute inset-y-0 left-0 w-full rounded-full opacity-80"
                      style={{ originX: 0 }}
                      initial={reduce ? false : { scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: 0.6, ease: EASE_OUT, delay: 0.3 + index * 0.14 }}
                    />
                  ) : null}
                </span>
              ) : null}
            </div>
            <span
              className={cn(
                // Wraps ("IN / PROGRESS") on narrow phones instead of cutting the word off.
                'text-[0.625rem] leading-[1.15] font-semibold tracking-wide uppercase min-[360px]:text-[0.6875rem]',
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
        'press-tilt group relative block overflow-hidden rounded-xl border p-4 text-left duration-300 ease-out-expo hover:-translate-y-0.5 sm:p-5',
        emphasis ? 'glass gradient-border surface-lift' : 'surface-lift border-border bg-surface-1 hover:border-primary/40',
        live && 'shadow-[0_0_0_1px_rgb(251_146_60/0.35),0_20px_50px_-24px_rgb(251_146_60/0.55)]',
        className,
      )}
    >
      {live ? <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 size-56 rounded-full bg-highlight/14 blur-3xl" /> : null}
      {emphasis && !live ? <span aria-hidden className="pointer-events-none absolute -top-24 -left-16 size-56 rounded-full bg-primary/12 blur-3xl" /> : null}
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
            {/* The hidden label matches the value: a finished visit has a date, not an arrival window. */}
            <dt className="sr-only">
              {visit.status === 'completed' ? t('visits.visitDate') : visit.status === 'canceled' ? t('common.date') : t('visits.window')}
            </dt>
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
