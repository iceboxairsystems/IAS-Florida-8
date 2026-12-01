import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarCheck2, CircleCheckBig, RefreshCw, Sun } from 'lucide-react';
import type { JobDetailDto, MembershipPlan } from '@ias/shared';
import { EmptyState, ErrorState, IconButton, Skeleton, useFormatters, zonedParts } from '@ias/ui';
import { useAuth } from '../../../auth/AuthProvider';
import { useJobDetails, useMyJobs } from '../api';
import { JobCard } from '../components/JobCard';
import { DateSwitcher } from '../components/DateSwitcher';
import { NextJobCard } from '../components/NextJobCard';
import { useFieldT } from '../i18n';
import { jobSortRank, pickNextJob } from '../jobState';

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
  const f = useFormatters();
  const { who } = useAuth();
  const [params, setParams] = useSearchParams();
  const nowParts = zonedParts(new Date());
  const today = nowParts.date;
  const requested = params.get('date');
  const date = requested && DATE_RE.test(requested) ? requested : today;
  const query = useMyJobs(date);
  const details = useJobDetails(query.data?.jobs);

  const jobs = useMemo(
    () =>
      [...(query.data?.jobs ?? [])].sort(
        (a, b) =>
          (a.window ? Date.parse(a.window.start) : Infinity) -
          (b.window ? Date.parse(b.window.start) : Infinity),
      ),
    [query.data],
  );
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

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <header className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow flex items-center gap-1.5 text-accent">
            <Sun aria-hidden className="size-3.5" />
            {f.date(today, 'day')}
          </p>
          <h1 className="mt-1.5 truncate font-display text-title leading-tight font-normal">
            {t(greetingKey(nowParts.minutes), { name: firstName })}
          </h1>
          {query.data ? (
            <p className="mt-1 text-[0.9375rem] text-muted">
              {jobs.length === 0
                ? t('field.day.noneShort')
                : t(jobs.length === 1 ? 'field.day.summaryOne' : 'field.day.summary', {
                    count: jobs.length,
                    done: doneCount,
                  })}
            </p>
          ) : null}
        </div>
        <IconButton
          label={t('field.day.refresh')}
          icon={<RefreshCw aria-hidden className={query.isFetching ? 'animate-spin' : ''} />}
          variant="ghost"
          onClick={() => void query.refetch()}
        />
      </header>

      <DateSwitcher value={date} today={today} onChange={setDate} />

      {query.isPending ? (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label={t('field.loading')}>
          <Skeleton className="h-72 rounded-2xl" />
          <Skeleton className="h-28 rounded-xl" />
          <Skeleton className="h-28 rounded-xl" />
        </div>
      ) : query.isError ? (
        <ErrorState onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : jobs.length === 0 ? (
        <EmptyState
          icon={<CalendarCheck2 aria-hidden />}
          title={date === today ? t('field.day.emptyToday') : t('field.day.empty')}
          description={t('field.day.emptyHint')}
        />
      ) : (
        <>
          {next ? (
            <NextJobCard
              job={next}
              member={memberPlan(details.get(next.id))}
              today={date === today}
            />
          ) : null}

          {open.length ? (
            <section aria-labelledby="field-later" className="flex flex-col gap-2.5">
              <h2 id="field-later" className="eyebrow text-subtle">
                {next ? t('field.day.later') : t('field.day.jobs')}
              </h2>
              <ul className="flex flex-col gap-2.5">
                {open.map((job) => (
                  <li key={job.id}>
                    <JobCard job={job} member={memberPlan(details.get(job.id))} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {finished.length ? (
            <section aria-labelledby="field-done" className="flex flex-col gap-2.5">
              <h2 id="field-done" className="eyebrow flex items-center gap-1.5 text-subtle">
                <CircleCheckBig aria-hidden className="size-3.5 text-success" />
                {t('field.day.finished')}
              </h2>
              <ul className="flex flex-col gap-2.5">
                {finished.map((job) => (
                  <li key={job.id}>
                    <JobCard job={job} member={memberPlan(details.get(job.id))} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {!next && doneCount === jobs.length ? (
            <p className="rounded-xl border border-success/25 bg-success/10 px-4 py-3 text-center text-sm font-semibold text-success">
              {t('field.day.allDone')}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
