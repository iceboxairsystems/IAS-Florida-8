import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { CalendarClock, CalendarDays, ChevronLeft, ChevronRight, ExternalLink, MapPin, Plus, Zap } from 'lucide-react';
import {
  AddressLink,
  AvatarGroup,
  Badge,
  Button,
  Card,
  DateInput,
  ErrorState,
  IconButton,
  PageHeader,
  PhoneLink,
  ScheduleGrid,
  SegmentedControl,
  Select,
  Sheet,
  Skeleton,
  StatusPill,
  addDays,
  cn,
  useFormatters,
  useIsDesktop,
  type ScheduleJob,
} from '@ias/ui';
import type { JobSummaryDto } from '@ias/shared';
import { useCalendar } from '../../api/jobs';
import { officeDashboard, useDashboard } from '../../api/dashboard';
import { useSettings } from '../../api/schedule';
import { LinkButton } from '../../components/LinkButton';
import { ScheduleDialog } from '../../components/ScheduleDialog';
import { JobRow } from '../../components/JobRow';
import { techColor } from '../../lib/colors';
import { useRememberedParams } from '../../lib/prefs';
import { dayRange, todayLocal, weekRange, zonedToUtc } from '../../lib/time';
import { usePageTitle } from '../../lib/title';
import { useAppT, usePlural } from '../../i18n';

type View = 'day' | 'week';

export function SchedulePage() {
  const t = useAppT();
  const p = usePlural();
  const f = useFormatters();
  const navigate = useNavigate();
  const desktop = useIsDesktop();
  usePageTitle(t('schedule.title'));
  useRememberedParams('schedule', ['view', 'tech']);
  const [params, setParams] = useSearchParams();
  const view: View = params.get('view') === 'week' ? 'week' : 'day';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? params.get('date')! : todayLocal();
  const techFilter = params.get('tech') ?? '';
  const [selected, setSelected] = useState<JobSummaryDto | null>(null);
  const [rescheduling, setRescheduling] = useState<JobSummaryDto | null>(null);
  const [unscheduledOpen, setUnscheduledOpen] = useState(false);

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const range = view === 'day' ? dayRange(date) : weekRange(date);
  const calendar = useCalendar(range.from, range.to, techFilter || undefined);
  const settings = useSettings();
  const dashboard = officeDashboard(useDashboard().data);

  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  const hours = settings.data?.settings.regularHours[weekday];
  const businessHours = hours
    ? { start: Number(hours.open.slice(0, 2)), end: Number(hours.close.slice(0, 2)) + (hours.close.endsWith('00') ? 0 : 1) }
    : null;

  const jobsById = useMemo(() => new Map((calendar.data?.jobs ?? []).map((j) => [j.id, j])), [calendar.data]);
  const gridJobs: ScheduleJob[] = useMemo(
    () =>
      (calendar.data?.jobs ?? [])
        .filter((j) => j.window && j.status !== 'canceled')
        .map((j) => ({
          id: j.id,
          number: j.displayNumber,
          title: j.emergency ? `${j.summary}` : j.summary,
          customer: j.customer.displayName,
          location: j.property.city,
          start: j.window!.start,
          end: j.window!.end,
          technicianIds: j.technicians.map((x) => x.id),
          status: j.status,
          type: j.emergency ? 'emergency' : j.type,
        })),
    [calendar.data],
  );
  const technicians = useMemo(
    () =>
      (calendar.data?.technicians ?? [])
        .filter((x) => !techFilter || x.id === techFilter)
        .map((x) => ({ id: x.id, name: x.name, color: techColor(x.color) })),
    [calendar.data, techFilter],
  );

  const step = view === 'day' ? 1 : 7;
  const week = weekRange(date).days;
  const label =
    view === 'day'
      ? f.date(`${date}T17:00:00Z`, 'full')
      : `${f.date(`${week[0]}T17:00:00Z`, 'medium')} – ${f.date(`${week[6]}T17:00:00Z`, 'medium')}`;
  const unscheduled = dashboard?.unscheduled;

  return (
    <>
      <PageHeader
        title={t('schedule.title')}
        subtitle={t('schedule.subtitle')}
        actions={
          <>
            <SegmentedControl
              aria-label={t('schedule.view')}
              value={view}
              onChange={(v) => update({ view: v === 'week' ? 'week' : null })}
              options={[
                { value: 'day', label: t('schedule.dayView') },
                { value: 'week', label: t('schedule.weekView'), icon: CalendarDays },
              ]}
            />
            <LinkButton to={`/jobs/new?date=${date}`} iconLeft={<Plus aria-hidden />}>
              {t('jobs.new')}
            </LinkButton>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
          <div className="flex items-center gap-1">
            <IconButton
              label={view === 'day' ? t('schedule.prevDay') : t('schedule.prevWeek')}
              icon={ChevronLeft}
              variant="outline"
              size="sm"
              onClick={() => update({ date: addDays(date, -step) })}
            />
            <IconButton
              label={view === 'day' ? t('schedule.nextDay') : t('schedule.nextWeek')}
              icon={ChevronRight}
              variant="outline"
              size="sm"
              onClick={() => update({ date: addDays(date, step) })}
            />
            <Button variant="ghost" size="sm" onClick={() => update({ date: null })} disabled={date === todayLocal()}>
              {t('date.today')}
            </Button>
          </div>
          <h2 className="order-1 min-w-0 basis-full font-display text-lg leading-tight font-normal sm:order-none sm:basis-auto sm:text-xl" aria-live="polite">
            {label}
          </h2>
          <div className="order-2 ml-auto flex w-full flex-wrap items-center gap-2 sm:order-none sm:w-auto">
            <DateInput
              label={t('schedule.pickDate')}
              hideLabel
              size="sm"
              value={date}
              onChange={(v) => v && update({ date: v === todayLocal() ? null : v })}
              wrapperClassName="min-w-[11rem] flex-1 sm:w-[11.5rem] sm:flex-none"
            />
            <Select
              label={t('schedule.technicianFilter')}
              hideLabel
              size="sm"
              value={techFilter}
              onChange={(e) => update({ tech: e.target.value || null })}
              options={[
                { value: '', label: t('schedule.allTechnicians') },
                ...(calendar.data?.technicians ?? []).map((x) => ({ value: x.id, label: x.name })),
              ]}
              wrapperClassName="min-w-[11rem] flex-1 sm:flex-none"
            />
          </div>
        </div>
      </PageHeader>

      {unscheduled && unscheduled.count > 0 ? (
        <button
          type="button"
          onClick={() => setUnscheduledOpen(true)}
          className="mb-4 flex w-full items-center gap-3 rounded-lg border border-warning/30 bg-warning/8 px-4 py-3 text-left text-sm text-warning transition-colors hover:bg-warning/12"
        >
          <CalendarClock aria-hidden className="size-5 shrink-0" />
          <span className="flex-1 font-semibold">{p('schedule.unscheduledCount', unscheduled.count)}</span>
          <ChevronRight aria-hidden className="size-4" />
        </button>
      ) : null}

      {calendar.isError && !calendar.data ? (
        <ErrorState onRetry={() => void calendar.refetch()} retrying={calendar.isFetching} />
      ) : !calendar.data ? (
        <Card padding="none" className="overflow-hidden">
          <div className="grid grid-cols-4 gap-px">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="space-y-3 p-4">
                <Skeleton className="h-8 w-32" />
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-16 w-full" />
              </div>
            ))}
          </div>
        </Card>
      ) : (
        <div className={cn('ias-schedule-motion transition-opacity', calendar.isFetching && calendar.isPlaceholderData && 'opacity-70')}>
          <ScheduleGrid
            view={view}
            date={zonedToUtc(date, '12:00')}
            technicians={technicians}
            jobs={gridJobs}
            businessHours={businessHours}
            showUnassigned={!techFilter}
            hourHeight={desktop ? 76 : 68}
            maxHeight={desktop ? 'min(72dvh, 900px)' : '70dvh'}
            onJobClick={(job) => setSelected(jobsById.get(job.id) ?? null)}
            onSlotClick={(slot) => {
              const q = new URLSearchParams({ date: slot.date, time: slot.time });
              if (slot.technicianId) q.set('tech', slot.technicianId);
              navigate(`/jobs/new?${q.toString()}`);
            }}
            onDayClick={(day) => update({ date: day, view: null })}
          />
        </div>
      )}

      <JobDrawer
        job={selected}
        onClose={() => setSelected(null)}
        onReschedule={(job) => {
          setSelected(null);
          setRescheduling(job);
        }}
      />
      {rescheduling ? (
        <ScheduleDialog job={rescheduling} open onClose={() => setRescheduling(null)} />
      ) : null}

      <Sheet
        open={unscheduledOpen}
        onClose={() => setUnscheduledOpen(false)}
        title={p('schedule.unscheduledCount', unscheduled?.count ?? 0)}
        width="md"
        footer={
          // The dashboard sends ten at most; the Jobs page has them all.
          <LinkButton to="/jobs?filter=unscheduled" variant="ghost" onClick={() => setUnscheduledOpen(false)}>
            {t('common.viewAll')}
          </LinkButton>
        }
      >
        <div className="-mx-4 divide-y divide-border sm:-mx-6">
          {(unscheduled?.jobs ?? []).map((job) => (
            <div key={job.id} className="flex items-center gap-2 pr-4 sm:pr-6">
              <JobRow job={job} className="flex-1" />
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setUnscheduledOpen(false);
                  setRescheduling(job);
                }}
              >
                {t('drawer.schedule')}
              </Button>
            </div>
          ))}
        </div>
      </Sheet>
    </>
  );
}

/** Side drawer with the essentials of a job clicked on the schedule. */
function JobDrawer({
  job,
  onClose,
  onReschedule,
}: {
  job: JobSummaryDto | null;
  onClose: () => void;
  onReschedule: (job: JobSummaryDto) => void;
}) {
  const t = useAppT();
  const f = useFormatters();
  const canReschedule = job && (job.status === 'scheduled' || job.status === 'unscheduled');
  return (
    <Sheet
      open={Boolean(job)}
      onClose={onClose}
      width="md"
      title={job ? job.summary : ''}
      description={job ? `${job.displayNumber} · ${t(`jobs.type.${job.type}`)}` : undefined}
      footer={
        job ? (
          <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            {canReschedule ? (
              <Button variant="outline" onClick={() => onReschedule(job)} iconLeft={<CalendarClock aria-hidden />}>
                {t('drawer.reschedule')}
              </Button>
            ) : null}
            <LinkButton to={`/jobs/${job.id}`} iconRight={<ExternalLink aria-hidden />}>
              {t('drawer.openJob')}
            </LinkButton>
          </div>
        ) : null
      }
    >
      {job ? (
        <div className="grid gap-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill kind="job" status={job.status} />
            {job.emergency ? (
              <Badge tone="danger" icon={Zap}>
                {t('jobs.emergency')}
              </Badge>
            ) : null}
          </div>
          <dl className="grid gap-4 text-sm">
            <div>
              <dt className="eyebrow mb-1 text-subtle">{t('drawer.window')}</dt>
              <dd className="font-semibold">{job.window ? f.window(job.window.start, job.window.end) : t('job.notScheduled')}</dd>
            </div>
            <div>
              <dt className="eyebrow mb-1 text-subtle">{t('drawer.customer')}</dt>
              <dd className="flex flex-col gap-1">
                <span className="font-semibold">{job.customer.displayName}</span>
                {job.customer.phone ? <PhoneLink phone={job.customer.phone} /> : null}
              </dd>
            </div>
            <div>
              <dt className="eyebrow mb-1 text-subtle">{t('drawer.address')}</dt>
              <dd>
                <AddressLink address={job.property} multiline />
              </dd>
            </div>
            <div>
              <dt className="eyebrow mb-1 text-subtle">{t('common.technicians')}</dt>
              <dd className="flex items-center gap-2">
                {job.technicians.length ? (
                  <>
                    <AvatarGroup size="sm" people={job.technicians.map((x) => ({ id: x.id, name: x.name, color: techColor(x.color) }))} />
                    <span>{job.technicians.map((x) => x.firstName).join(', ')}</span>
                  </>
                ) : (
                  <Badge tone="warning">{t('jobs.unassigned')}</Badge>
                )}
              </dd>
            </div>
          </dl>
          <p className="flex items-center gap-1.5 text-caption text-subtle">
            <MapPin aria-hidden className="size-3.5" />
            {job.property.city}, {job.property.state} {job.property.zip}
          </p>
        </div>
      ) : null}
    </Sheet>
  );
}
