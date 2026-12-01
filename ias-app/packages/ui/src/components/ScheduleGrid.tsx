import { useEffect, useMemo, useRef, type MouseEvent } from 'react';
import { Zap } from 'lucide-react';
import type { JobStatus, JobType } from '@ias/shared';
import { cn } from '../lib/cn';
import { calendarDate, weekDays, zonedParts, type DateLike } from '../lib/datetime';
import { useNow } from '../lib/hooks';
import { toneText, type Tone } from '../lib/tones';
import { useT } from '../providers/I18nProvider';
import { useFormatters } from '../providers/useFormatters';
import { Avatar, AvatarGroup, type AvatarColor } from './Avatar';
import { getStatusTone } from './StatusPill';

export interface ScheduleTechnician {
  id: string;
  name: string;
  color?: AvatarColor;
  avatarUrl?: string | null;
  /** Second line under the name ("Lead tech", "On call"). */
  subtitle?: string;
}

export interface ScheduleJob {
  id: string;
  /** Human number: "J-1042". */
  number?: string;
  title: string;
  customer?: string;
  /** Short area or street ("Coral Gables"). */
  location?: string;
  start: DateLike;
  end: DateLike;
  technicianIds: string[];
  status: JobStatus;
  type?: JobType;
}

export interface ScheduleSlot {
  technicianId: string | null;
  /** YYYY-MM-DD in the business time zone. */
  date: string;
  /** HH:MM wall-clock time in the business time zone. */
  time: string;
}

export interface ScheduleGridProps {
  view?: 'day' | 'week';
  /** Day to show (day view) or any day of the week to show (week view). */
  date: DateLike;
  technicians: ScheduleTechnician[];
  jobs: ScheduleJob[];
  /** First and last hour on the grid. Default 7 → 22 (7 AM – 10 PM). */
  startHour?: number;
  endHour?: number;
  /** Pixels per hour in day view. Default 72. */
  hourHeight?: number;
  /** Rounding for slot clicks, minutes. Default 30. */
  slotMinutes?: number;
  /** Office hours to keep unshaded, in hours. Default 8 → 17. Pass null to disable shading. */
  businessHours?: { start: number; end: number } | null;
  /** Fixed "now" (tests, demos). Default: live clock. */
  now?: Date;
  weekStartsOn?: 0 | 1;
  /** Show an "Unassigned" column (day view). Default: when any job has no technician. */
  showUnassigned?: boolean;
  onJobClick?: (job: ScheduleJob) => void;
  onSlotClick?: (slot: ScheduleSlot) => void;
  onDayClick?: (date: string) => void;
  /** Max height of the scroll area in day view (e.g. "70dvh"). */
  maxHeight?: number | string;
  className?: string;
}

/* Opaque tinted blocks so grid lines don't show through. */
const blockTone: Record<Tone, string> = {
  neutral: 'bg-[color-mix(in_oklab,var(--ias-neutral)_12%,var(--ias-surface-1))] border-l-neutral',
  primary: 'bg-[color-mix(in_oklab,var(--ias-primary)_15%,var(--ias-surface-1))] border-l-primary',
  accent: 'bg-[color-mix(in_oklab,var(--ias-highlight)_11%,var(--ias-surface-1))] border-l-highlight',
  success: 'bg-[color-mix(in_oklab,var(--ias-success)_11%,var(--ias-surface-1))] border-l-success',
  warning: 'bg-[color-mix(in_oklab,var(--ias-warning)_9%,var(--ias-surface-2))] border-l-warning',
  danger: 'bg-[color-mix(in_oklab,var(--ias-danger)_14%,var(--ias-surface-1))] border-l-danger',
  info: 'bg-[color-mix(in_oklab,var(--ias-info)_14%,var(--ias-surface-1))] border-l-info',
  violet: 'bg-[color-mix(in_oklab,var(--ias-violet)_16%,var(--ias-surface-1))] border-l-violet',
};

const dotTone: Record<Tone, string> = {
  neutral: 'bg-neutral',
  primary: 'bg-primary',
  accent: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  violet: 'bg-violet',
};

interface PlacedJob {
  job: ScheduleJob;
  startMin: number;
  endMin: number;
  lane: number;
  lanes: number;
}

/** Side-by-side layout for overlapping jobs (clusters + greedy lanes). */
export function layoutOverlaps(items: { job: ScheduleJob; startMin: number; endMin: number }[]): PlacedJob[] {
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const placed: PlacedJob[] = [];
  let cluster: PlacedJob[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    for (const p of cluster) p.lanes = laneEnds.length;
    placed.push(...cluster);
    cluster = [];
    laneEnds = [];
  };
  for (const item of sorted) {
    if (item.startMin >= clusterEnd && cluster.length) flush();
    let lane = laneEnds.findIndex((end) => end <= item.startMin);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(item.endMin);
    } else laneEnds[lane] = item.endMin;
    cluster.push({ ...item, lane, lanes: 1 });
    clusterEnd = Math.max(clusterEnd === -Infinity ? item.endMin : clusterEnd, item.endMin);
  }
  if (cluster.length) flush();
  return placed;
}

/**
 * Dispatch board. Day view: technician columns × hours (7 AM–10 PM) with jobs positioned by
 * start/end, overlaps side by side and a live "now" line. Week view: days × compact job chips.
 * All times are shown in America/New_York.
 */
export function ScheduleGrid(props: ScheduleGridProps) {
  return props.view === 'week' ? <WeekView {...props} /> : <DayView {...props} />;
}

/* ─────────────────────────── Day view ─────────────────────────── */

function DayView({
  date,
  technicians,
  jobs,
  startHour = 7,
  endHour = 22,
  hourHeight = 72,
  slotMinutes = 30,
  businessHours = { start: 8, end: 17 },
  now: nowProp,
  showUnassigned,
  onJobClick,
  onSlotClick,
  maxHeight,
  className,
}: ScheduleGridProps) {
  const t = useT();
  const f = useFormatters();
  const now = useNow(nowProp);
  const scrollRef = useRef<HTMLDivElement>(null);
  const day = zonedParts(date).date;
  const gridStart = startHour * 60;
  const gridEnd = endHour * 60;
  const totalHeight = ((gridEnd - gridStart) / 60) * hourHeight;
  const px = (minutes: number) => ((minutes - gridStart) / 60) * hourHeight;

  const dayJobs = useMemo(
    () =>
      jobs
        .map((job) => {
          const s = zonedParts(job.start);
          const e = zonedParts(job.end);
          if (s.date !== day) return null;
          const endMin = e.date === day ? e.minutes : 24 * 60;
          return { job, startMin: Math.max(gridStart, s.minutes), endMin: Math.min(gridEnd, Math.max(endMin, s.minutes + 15)) };
        })
        .filter((x): x is { job: ScheduleJob; startMin: number; endMin: number } => x !== null && x.endMin > gridStart && x.startMin < gridEnd),
    [jobs, day, gridStart, gridEnd],
  );

  const hasUnassigned = dayJobs.some((j) => j.job.technicianIds.length === 0);
  const columns: (ScheduleTechnician | null)[] = [...technicians, ...((showUnassigned ?? hasUnassigned) ? [null] : [])];

  const placedByColumn = useMemo(() => {
    const map = new Map<string, PlacedJob[]>();
    for (const col of columns) {
      const key = col?.id ?? '__unassigned';
      const items = dayJobs.filter((j) => (col ? j.job.technicianIds.includes(col.id) : j.job.technicianIds.length === 0));
      map.set(key, layoutOverlaps(items));
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayJobs, technicians, showUnassigned, hasUnassigned]);

  const nowParts = zonedParts(now);
  const showNow = nowParts.date === day && nowParts.minutes >= gridStart && nowParts.minutes <= gridEnd;

  /* Start scrolled near "now" (or the first job). */
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || el.scrollHeight <= el.clientHeight) return;
    const first = showNow ? nowParts.minutes : Math.min(...dayJobs.map((j) => j.startMin), gridStart + 60);
    el.scrollTop = Math.max(0, px(first) - hourHeight * 1.25);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day]);

  const hours = Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i);

  const slotClick = (event: MouseEvent<HTMLDivElement>, technicianId: string | null) => {
    if (!onSlotClick || event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const minutes = gridStart + Math.floor((((event.clientY - rect.top) / hourHeight) * 60) / slotMinutes) * slotMinutes;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    onSlotClick({ technicianId, date: day, time: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` });
  };

  const gridTemplate = `4rem repeat(${columns.length}, minmax(11rem, 1fr))`;

  return (
    <section
      aria-label={`${t('schedule.label')} · ${f.date(calendarDate(day), 'day')}`}
      className={cn('overflow-hidden rounded-xl border border-border bg-surface-1 shadow-card', className)}
    >
      <div ref={scrollRef} className="relative overflow-auto overscroll-contain" style={{ maxHeight }}>
        <div className="grid min-w-max" style={{ gridTemplateColumns: gridTemplate }}>
          {/* Header row */}
          <div className="sticky top-0 left-0 z-30 border-b border-border bg-surface-1" />
          {columns.map((col) => {
            const placed = placedByColumn.get(col?.id ?? '__unassigned') ?? [];
            const booked = placed.reduce((sum, p) => sum + (p.endMin - p.startMin), 0);
            return (
              <div
                key={col?.id ?? '__unassigned'}
                className="sticky top-0 z-20 flex items-center gap-2.5 border-b border-l border-border bg-surface-1/95 px-3 py-2.5 backdrop-blur"
              >
                {col ? (
                  <Avatar name={col.name} src={col.avatarUrl} color={col.color} colorSeed={col.id} size="sm" decorative />
                ) : (
                  <span aria-hidden className="grid size-8 place-items-center rounded-full border-2 border-dashed border-border-strong text-caption text-subtle">
                    ?
                  </span>
                )}
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-fg">{col ? col.name : t('schedule.unassigned')}</div>
                  <div className="truncate text-[0.6875rem] text-subtle tabular-nums">
                    {placed.length === 0
                      ? t('schedule.noJobs')
                      : `${placed.length === 1 ? t('schedule.oneJob') : t('schedule.jobsCount', { count: placed.length })} · ${f.number(booked / 60, { maximumFractionDigits: 1 })}h`}
                    {col?.subtitle ? ` · ${col.subtitle}` : ''}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Time gutter */}
          <div className="sticky left-0 z-10 bg-surface-1" style={{ height: totalHeight }} aria-hidden>
            {hours.map((h, i) => (
              <span
                key={h}
                className={cn(
                  'absolute right-2 text-[0.6875rem] font-medium whitespace-nowrap text-subtle tabular-nums',
                  i === 0 ? 'translate-y-1' : i === hours.length - 1 ? '-translate-y-full' : '-translate-y-1/2',
                )}
                style={{ top: px(h * 60) }}
              >
                {f.clock(h * 60)}
              </span>
            ))}
            {showNow ? (
              <span
                className="absolute right-1 z-10 -translate-y-1/2 rounded-pill bg-highlight px-1.5 py-0.5 text-[0.625rem] font-bold text-on-sunset tabular-nums shadow-glow-sunset"
                style={{ top: px(nowParts.minutes) }}
              >
                {f.clock(nowParts.minutes)}
              </span>
            ) : null}
          </div>

          {/* Technician columns */}
          {columns.map((col, colIndex) => {
            const placed = placedByColumn.get(col?.id ?? '__unassigned') ?? [];
            return (
              <div
                key={col?.id ?? '__unassigned'}
                role="list"
                aria-label={col ? col.name : t('schedule.unassigned')}
                onClick={(e) => slotClick(e, col?.id ?? null)}
                className={cn('relative border-l border-border', onSlotClick && 'cursor-cell', !col && 'bg-fg/[0.015]')}
                style={{
                  height: totalHeight,
                  backgroundImage:
                    'linear-gradient(to bottom, var(--ias-schedule-line) 1px, transparent 1px), linear-gradient(to bottom, var(--ias-schedule-line-faint) 1px, transparent 1px)',
                  backgroundSize: `100% ${hourHeight}px, 100% ${hourHeight / 2}px`,
                }}
              >
                {businessHours ? (
                  <>
                    <OffHours top={0} height={Math.max(0, px(businessHours.start * 60))} />
                    <OffHours top={px(businessHours.end * 60)} height={Math.max(0, totalHeight - px(businessHours.end * 60))} />
                  </>
                ) : null}
                {showNow ? (
                  <div aria-hidden className="pointer-events-none absolute inset-x-0 z-[8]" style={{ top: px(nowParts.minutes) }}>
                    <div className="h-0.5 bg-highlight shadow-[0_0_10px_rgb(251_146_60/0.7)]" />
                    {colIndex === 0 ? <div className="absolute -top-[5px] -left-[6px] size-3 rounded-full bg-highlight ring-2 ring-surface-1" /> : null}
                  </div>
                ) : null}
                {placed.map((p) => (
                  <JobBlock
                    key={p.job.id}
                    placed={p}
                    top={px(p.startMin)}
                    height={Math.max(24, px(p.endMin) - px(p.startMin))}
                    technicians={technicians}
                    onClick={onJobClick}
                  />
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function OffHours({ top, height }: { top: number; height: number }) {
  if (height <= 0) return null;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 bg-[repeating-linear-gradient(135deg,transparent_0_7px,var(--ias-schedule-line-faint)_7px_8px)] bg-fg/[0.012]"
      style={{ top, height }}
    />
  );
}

function JobBlock({
  placed,
  top,
  height,
  technicians,
  onClick,
}: {
  placed: PlacedJob;
  top: number;
  height: number;
  technicians: ScheduleTechnician[];
  onClick?: (job: ScheduleJob) => void;
}) {
  const t = useT();
  const f = useFormatters();
  const { job, lane, lanes } = placed;
  const tone = getStatusTone('job', job.status);
  const range = f.clockRange(placed.startMin, placed.endMin);
  const compact = height < 48;
  const roomy = height >= 92;
  const emergency = job.type === 'emergency';
  const live = job.status === 'in_progress' || job.status === 'en_route';
  const gap = 3;
  const label = [job.number, job.title, range, job.customer, t(`status.job.${job.status}`)].filter(Boolean).join(', ');
  const techs = technicians.filter((tech) => job.technicianIds.includes(tech.id));

  return (
    <div
      role="listitem"
      className="absolute z-[6]"
      style={{
        top: top + 1,
        height: height - 2,
        left: `calc(${(lane / lanes) * 100}% + ${gap}px)`,
        width: `calc(${100 / lanes}% - ${gap * 2}px)`,
      }}
    >
      <button
        type="button"
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation();
          onClick?.(job);
        }}
        className={cn(
          'group/job flex size-full flex-col overflow-hidden rounded-md border border-l-[3px] border-border px-2 text-left shadow-[0_2px_8px_-2px_rgb(0_0_0/0.25)]',
          'transition-[transform,box-shadow,filter] duration-200 ease-out-expo hover:z-10 hover:-translate-y-px hover:shadow-pop focus-visible:z-10',
          blockTone[tone],
          compact ? 'justify-center py-0.5' : 'py-1.5',
          job.status === 'canceled' && 'opacity-60',
        )}
      >
        {compact ? (
          <span className="flex min-w-0 items-center gap-1.5 text-[0.75rem] leading-tight">
            {emergency ? <Zap aria-hidden className="size-3 shrink-0 fill-current text-accent" /> : null}
            <span className="shrink-0 font-semibold text-muted tabular-nums">{f.clock(placed.startMin)}</span>
            <span className={cn('truncate font-semibold text-fg', job.status === 'canceled' && 'line-through')}>{job.title}</span>
          </span>
        ) : (
          <>
            <span className="flex min-w-0 items-center gap-1.5">
              {live ? <span aria-hidden className={cn('size-1.5 shrink-0 animate-pulse-dot rounded-full', dotTone[tone], toneText[tone])} /> : null}
              {emergency ? <Zap aria-hidden className="size-3.5 shrink-0 fill-current text-accent" /> : null}
              <span className={cn('truncate text-[0.8125rem] leading-snug font-semibold text-fg', job.status === 'canceled' && 'line-through')}>
                {job.title}
              </span>
            </span>
            <span className="truncate text-[0.75rem] leading-snug text-muted tabular-nums">
              {range}
              {job.number ? ` · ${job.number}` : ''}
            </span>
            {job.customer && height >= 64 ? (
              <span className="truncate text-[0.75rem] leading-snug text-muted">
                {job.customer}
                {job.location ? ` · ${job.location}` : ''}
              </span>
            ) : null}
            {roomy ? (
              <span className="mt-auto flex items-center justify-between gap-2 pt-1">
                <span className={cn('text-[0.6875rem] font-bold tracking-wide uppercase', toneText[tone])}>
                  {t(`status.job.${job.status}`)}
                </span>
                {techs.length > 1 ? <AvatarGroup people={techs.map((x) => ({ id: x.id, name: x.name, color: x.color }))} size="xs" /> : null}
              </span>
            ) : null}
          </>
        )}
      </button>
    </div>
  );
}

/* ─────────────────────────── Week view ─────────────────────────── */

function WeekView({
  date,
  technicians,
  jobs,
  now: nowProp,
  weekStartsOn = 0,
  onJobClick,
  onDayClick,
  className,
}: ScheduleGridProps) {
  const t = useT();
  const f = useFormatters();
  const now = useNow(nowProp);
  const today = zonedParts(now).date;
  const days = weekDays(date, weekStartsOn);
  const techById = useMemo(() => new Map(technicians.map((tech) => [tech.id, tech])), [technicians]);

  const byDay = useMemo(() => {
    const map = new Map<string, { job: ScheduleJob; startMin: number; endMin: number }[]>();
    for (const job of jobs) {
      const s = zonedParts(job.start);
      const e = zonedParts(job.end);
      const list = map.get(s.date) ?? [];
      list.push({ job, startMin: s.minutes, endMin: e.date === s.date ? e.minutes : 24 * 60 });
      map.set(s.date, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.startMin - b.startMin);
    return map;
  }, [jobs]);

  const weekdayFmt = new Intl.DateTimeFormat(f.locale, { weekday: 'short', timeZone: 'UTC' });
  const dayFmt = new Intl.DateTimeFormat(f.locale, { day: 'numeric', timeZone: 'UTC' });

  return (
    <section
      aria-label={t('schedule.label')}
      className={cn('grid grid-cols-1 gap-2 md:grid-cols-7 md:gap-0 md:overflow-hidden md:rounded-xl md:border md:border-border md:bg-surface-1 md:shadow-card', className)}
    >
      {days.map((day, index) => {
        const items = byDay.get(day) ?? [];
        const isToday = day === today;
        const anchor = calendarDate(day);
        return (
          <div
            key={day}
            className={cn(
              'flex min-w-0 flex-col rounded-xl border border-border bg-surface-1 md:rounded-none md:border-0 md:bg-transparent',
              index > 0 && 'md:border-l md:border-border',
              isToday && 'md:bg-primary/[0.04]',
            )}
          >
            <button
              type="button"
              onClick={() => onDayClick?.(day)}
              disabled={!onDayClick}
              aria-current={isToday ? 'date' : undefined}
              className={cn(
                'flex items-center gap-2.5 px-3 py-2.5 text-left disabled:cursor-default md:flex-col md:items-start md:gap-0.5 md:border-b md:border-border',
                items.length > 0 && 'border-b border-border',
              )}
            >
              <span className={cn('eyebrow', isToday ? 'text-primary' : 'text-subtle')}>{weekdayFmt.format(anchor)}</span>
              <span
                className={cn(
                  'grid h-8 min-w-8 place-items-center rounded-full px-1.5 font-display text-xl leading-none tabular-nums',
                  isToday ? 'bg-primary font-medium text-primary-fg shadow-glow-ice' : 'text-fg',
                )}
              >
                {dayFmt.format(anchor)}
              </span>
              <span className="ml-auto text-[0.6875rem] text-subtle tabular-nums md:ml-0">
                {items.length === 0 ? '' : items.length === 1 ? t('schedule.oneJob') : t('schedule.jobsCount', { count: items.length })}
              </span>
            </button>
            <ul role="list" className={cn('flex-col gap-1.5 p-2 md:flex md:min-h-64', items.length > 0 ? 'flex' : 'hidden')}>
              {items.map(({ job, startMin, endMin }) => {
                const tone = getStatusTone('job', job.status);
                const techs = job.technicianIds.map((id) => techById.get(id)).filter((x): x is ScheduleTechnician => Boolean(x));
                return (
                  <li key={job.id}>
                    <button
                      type="button"
                      onClick={() => onJobClick?.(job)}
                      aria-label={[job.title, f.clockRange(startMin, endMin), job.customer, t(`status.job.${job.status}`)].filter(Boolean).join(', ')}
                      className={cn(
                        'flex w-full flex-col gap-0.5 rounded-md border border-l-[3px] border-border px-2 py-1.5 text-left transition-[transform,box-shadow] duration-150 hover:-translate-y-px hover:shadow-pop',
                        blockTone[tone],
                        job.status === 'canceled' && 'opacity-60',
                      )}
                    >
                      <span className="flex items-center gap-1 text-[0.6875rem] font-semibold text-muted tabular-nums">
                        {job.type === 'emergency' ? <Zap aria-hidden className="size-3 fill-current text-accent" /> : null}
                        {f.clockRange(startMin, endMin)}
                      </span>
                      <span className="truncate text-[0.8125rem] leading-snug font-semibold text-fg">{job.title}</span>
                      <span className="flex items-center justify-between gap-1">
                        <span className="truncate text-[0.6875rem] text-muted">{job.customer}</span>
                        {techs.length ? (
                          <AvatarGroup people={techs.map((x) => ({ id: x.id, name: x.name, color: x.color }))} size="xs" max={2} />
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })}
              {items.length === 0 ? <li className="hidden px-1 py-2 text-[0.6875rem] text-subtle md:block">—</li> : null}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

