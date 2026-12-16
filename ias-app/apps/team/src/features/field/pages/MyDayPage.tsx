import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { motion } from 'motion/react';
import { CalendarCheck2, CircleCheckBig, RefreshCw, Sun, WifiOff, XCircle } from 'lucide-react';
import type { JobDetailDto, MembershipPlan } from '@ias/shared';
import { Button, EmptyState, ErrorState, IconButton, Skeleton, cn, useFormatters, zonedParts } from '@ias/ui';
import { useAuth } from '../../../auth/AuthProvider';
import { EASE_OUT, Stagger, StaggerItem } from '../../../lib/motion';
import { useJobDetails, useMyJobs } from '../api';
import { JobCard } from '../components/JobCard';
import { DateSwitcher } from '../components/DateSwitcher';
import { NextJobCard } from '../components/NextJobCard';
import { useFieldT } from '../i18n';
import { jobSortRank, pickNextJob } from '../jobState';
import { usePullToRefresh } from '../pullToRefresh';
import { usePageTitle } from '../../../lib/title';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function memberPlan(detail: JobDetailDto | undefined): MembershipPlan | null {
  const m = detail?.membership;
  return m && (m.status === 'active' || m.status === 'past_due') ? m.plan : null;
}

function greetingKey(minutes: number) {
  if (minutes < 12 * 60) return 'field.greeting.morning' as const;
  if (minutes < 18 * 60) return 'field.greeting.afternoon' as const;
  return 'field.greeting.evening' as const;
}

/** "My day": the technician's jobs for one day, the next one front and center. */
export function MyDayPage() {
  const t = useFieldT();
  usePageTitle(t('field.nav.myDay'));
  const f = useFormatters();
  const { who } = useAuth();
  const [params, setParams] = useSearchParams();
  const nowParts = zonedParts(new Date());
  const today = nowParts.date;
  const requested = params.get('date');
  const date = requested && DATE_RE.test(requested) ? requested : today;
  const query = useMyJobs(date);
  const details = useJobDetails(query.data?.jobs);
  const pullToRefresh = usePullToRefresh(() => query.refetch());

  const allJobs = useMemo(
    () =>
      [...(query.data?.jobs ?? [])].sort(
        (a, b) =>
          (a.window ? Date.parse(a.window.start) : Infinity) -
          (b.window ? Date.parse(b.window.start) : Infinity),
      ),
    [query.data],
  );
  // Canceled visits stay visible (greyed, last) so a job that disappears on the road is explained,
  // but they don't count as work of the day.
  const canceled = allJobs.filter((j) => j.status === 'canceled');
  const jobs = allJobs.filter((j) => j.status !== 'canceled');
  const next = pickNextJob(jobs);
  const others = jobs.filter((j) => j.id !== next?.id);
  const open = others.filter((j) => jobSortRank(j) <= 2);
  const finished = others.filter((j) => jobSortRank(j) > 2);
  const doneCount = jobs.filter((j) => j.status === 'completed').length;

  const setDate = (value: string) =>
    setParams(
      (prev) => {
        const nextParams = new URLSearchParams(prev);
        if (value === today) nextParams.delete('date');
        else nextParams.set('date', value);
        return nextParams;
      },
      { replace: true, preventScrollReset: true },
    );

  const firstName = who?.name.split(' ')[0] ?? '';
  const summary =
    jobs.length === 0
      ? t('field.day.noneShort')
      : [
          jobs.length === 1 ? t('field.day.jobsOne') : t('field.day.jobsMany', { count: jobs.length }),
          doneCount === 1 ? t('field.day.doneOne') : t('field.day.doneMany', { done: doneCount }),
        ].join(' · ');

  const offlineNoData = query.isPending && query.fetchStatus === 'paused';

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      {/* Pull-to-refresh indicator: opens as the finger drags the page down from the top. */}
      <div
        aria-hidden={!pullToRefresh.refreshing}
        role={pullToRefresh.refreshing ? 'status' : undefined}
        className={cn('-mb-5 flex items-center justify-center overflow-hidden text-subtle transition-[height] duration-150', pullToRefresh.refreshing && 'mb-0')}
        style={{ height: pullToRefresh.refreshing ? 40 : pullToRefresh.pull }}
      >
        <span className={cn('flex items-center gap-2 text-caption font-semibold', pullToRefresh.ready && 'text-primary')}>
          <RefreshCw
            aria-hidden
            className={cn('size-4 transition-transform', pullToRefresh.refreshing && 'animate-spin')}
            style={pullToRefresh.refreshing ? undefined : { transform: `rotate(${pullToRefresh.pull * 3}deg)` }}
          />
          {pullToRefresh.refreshing ? t('field.day.refreshing') : pullToRefresh.ready ? t('field.day.releaseToRefresh') : null}
        </span>
      </div>
      <header className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow flex items-center gap-1.5 text-accent">
            <Sun aria-hidden className="size-3.5" />
            {f.date(today, 'day')}
          </p>
          <h1 className="mt-1.5 font-display text-title leading-tight font-normal">
            {t(greetingKey(nowParts.minutes), { name: firstName })}
          </h1>
          {query.data ? <p className="mt-1 text-[0.9375rem] text-muted">{summary}</p> : null}
        </div>
        <IconButton
          label={t('field.day.refresh')}
          icon={<RefreshCw aria-hidden className={query.isFetching ? 'animate-spin' : ''} />}
          variant="ghost"
          onClick={() => void query.refetch()}
        />
      </header>

      <DateSwitcher value={date} today={today} onChange={setDate} />

      {offlineNoData ? (
        <EmptyState
          icon={<WifiOff aria-hidden />}
          title={t('field.day.offlineTitle')}
          description={t('field.day.offlineHint')}
          action={
            <Button size="lg" onClick={() => void query.refetch()} iconLeft={<RefreshCw aria-hidden />}>
              {t('field.day.tryAgain')}
            </Button>
          }
        />
      ) : query.isPending ? (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label={t('field.loading')}>
          <Skeleton className="h-72 rounded-2xl" />
          <Skeleton className="h-28 rounded-xl" />
          <Skeleton className="h-28 rounded-xl" />
        </div>
      ) : query.isError ? (
        <ErrorState onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : allJobs.length === 0 ? (
        <EmptyState
          icon={<CalendarCheck2 aria-hidden />}
          title={date === today ? t('field.day.emptyToday') : t('field.day.empty')}
          description={t('field.day.emptyHint')}
        />
      ) : (
        <motion.div key={date} className="flex flex-col gap-5" initial="hidden" animate="show">
          {next ? (
            <motion.div
              variants={{ hidden: { opacity: 0, y: 14, scale: 0.985 }, show: { opacity: 1, y: 0, scale: 1 } }}
              transition={{ duration: 0.36, ease: EASE_OUT }}
            >
              <NextJobCard job={next} member={memberPlan(details.get(next.id))} today={date === today} />
            </motion.div>
          ) : null}

          {open.length ? (
            <section aria-labelledby="field-later" className="flex flex-col gap-2.5">
              <h2 id="field-later" className="eyebrow text-subtle">
                {next ? t('field.day.later') : t('field.day.jobs')}
              </h2>
              <Stagger as="ul" delay={0.12} className="flex flex-col gap-2.5">
                {open.map((job) => (
                  <StaggerItem as="li" key={job.id}>
                    <JobCard job={job} member={memberPlan(details.get(job.id))} />
                  </StaggerItem>
                ))}
              </Stagger>
            </section>
          ) : null}

          {finished.length ? (
            <section aria-labelledby="field-done" className="flex flex-col gap-2.5">
              <h2 id="field-done" className="eyebrow flex items-center gap-1.5 text-subtle">
                <CircleCheckBig aria-hidden className="size-3.5 text-success" />
                {t('field.day.finished')}
              </h2>
              <Stagger as="ul" delay={0.2} className="flex flex-col gap-2.5">
                {finished.map((job) => (
                  <StaggerItem as="li" key={job.id}>
                    <JobCard job={job} member={memberPlan(details.get(job.id))} />
                  </StaggerItem>
                ))}
              </Stagger>
            </section>
          ) : null}

          {canceled.length ? (
            <section aria-labelledby="field-canceled" className="flex flex-col gap-2.5">
              <h2 id="field-canceled" className="eyebrow flex items-center gap-1.5 text-subtle">
                <XCircle aria-hidden className="size-3.5" />
                {t('field.day.canceled')}
              </h2>
              <Stagger as="ul" delay={0.24} className="flex flex-col gap-2.5">
                {canceled.map((job) => (
                  <StaggerItem as="li" key={job.id}>
                    <JobCard job={job} />
                  </StaggerItem>
                ))}
              </Stagger>
            </section>
          ) : null}

          {!next && jobs.length > 0 && doneCount === jobs.length ? (
            <motion.p
              variants={{ hidden: { opacity: 0, scale: 0.96 }, show: { opacity: 1, scale: 1 } }}
              transition={{ duration: 0.3, ease: EASE_OUT }}
              className="rounded-xl border border-success/25 bg-success/10 px-4 py-3 text-center text-sm font-semibold text-success"
            >
              {t('field.day.allDone')}
            </motion.p>
          ) : null}
        </motion.div>
      )}
    </div>
  );
}
