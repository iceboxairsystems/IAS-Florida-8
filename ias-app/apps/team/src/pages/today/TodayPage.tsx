import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  AlertTriangle,
  CalendarPlus,
  CircleDollarSign,
  FileText,
  Inbox,
  PiggyBank,
  Plus,
  UserCheck,
  UserX,
  Wallet,
  Wrench,
} from 'lucide-react';
import {
  Avatar,
  Badge,
  Card,
  EmptyState,
  ErrorState,
  List,
  PageHeader,
  SegmentedControl,
  Skeleton,
  StatCard,
  StatusPill,
  addDays,
  cn,
  useFormatters,
} from '@ias/ui';
import { DASHBOARD_STATUS_ORDER, type JobSummaryDto, type OfficeDashboardDto } from '@ias/shared';
import { officeDashboard, useDashboard } from '../../api/dashboard';
import { useCalendar } from '../../api/jobs';
import { useWho } from '../../auth/AuthProvider';
import { hasPermission } from '../../auth/logic';
import { JobRow } from '../../components/JobRow';
import { LinkButton } from '../../components/LinkButton';
import { LinkListItem } from '../../components/LinkListItem';
import { SectionCard } from '../../components/SectionCard';
import { techColor } from '../../lib/colors';
import { AnimatedNumber, Stagger, StaggerItem } from '../../lib/motion';
import { dayRange, greetingPeriod, localDate, todayLocal } from '../../lib/time';
import { usePageTitle } from '../../lib/title';
import { useAppT, usePlural } from '../../i18n';

export function TodayPage() {
  const t = useAppT();
  const who = useWho();
  usePageTitle(t('nav.today'));
  const dashboard = useDashboard();
  const data = officeDashboard(dashboard.data);
  const firstName = who.name.split(' ')[0] ?? who.name;
  const greeting = t(`today.greeting.${greetingPeriod()}`, { name: firstName });

  return (
    <>
      <PageHeader
        eyebrow={<TodayEyebrow data={data} />}
        title={greeting}
        subtitle={data ? <TodaySummary data={data} /> : <span aria-hidden className="skeleton inline-block h-5 w-72 max-w-full rounded-md align-middle" />}
        actions={
          hasPermission(who, 'jobs.schedule') ? (
            <div className="grid w-full gap-2.5 min-[400px]:grid-cols-2 sm:flex sm:w-auto">
              <LinkButton to="/schedule" variant="outline" iconLeft={<CalendarPlus aria-hidden />}>
                {t('today.scheduleVisit')}
              </LinkButton>
              <LinkButton to="/jobs/new" iconLeft={<Plus aria-hidden />}>
                {t('jobs.new')}
              </LinkButton>
            </div>
          ) : null
        }
      />
      {dashboard.isError && !data ? (
        <ErrorState onRetry={() => void dashboard.refetch()} retrying={dashboard.isFetching} />
      ) : (
        <TodayBody data={data} />
      )}
    </>
  );
}

function TodayEyebrow({ data }: { data: OfficeDashboardDto | null }) {
  const f = useFormatters();
  return <>{f.date(data ? `${data.date}T17:00:00Z` : new Date(), 'full')}</>;
}

function TodaySummary({ data }: { data: OfficeDashboardDto }) {
  const p = usePlural();
  const inProgress =
    (data.today.groups.find((g) => g.status === 'in_progress')?.jobs.length ?? 0) +
    (data.today.groups.find((g) => g.status === 'en_route')?.jobs.length ?? 0);
  const parts = [
    p('today.summary.jobs', data.today.total),
    inProgress ? p('today.summary.live', inProgress) : null,
    data.serviceRequests.newCount ? p('today.summary.requests', data.serviceRequests.newCount) : null,
    data.unpaidInvoices.count ? p('today.summary.unpaid', data.unpaidInvoices.count) : null,
  ].filter(Boolean);
  return <>{parts.join(' · ')}</>;
}

/** Jobs per day over the last seven days (today last), from the calendar. */
function useJobsTrend(enabled: boolean): number[] | undefined {
  const today = todayLocal();
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)), [today]);
  const range = { from: dayRange(days[0]!).from, to: dayRange(today).to };
  const calendar = useCalendar(range.from, range.to);
  return useMemo(() => {
    if (!enabled || !calendar.data) return undefined;
    const counts = new Map(days.map((d) => [d, 0]));
    for (const job of calendar.data.jobs) {
      if (!job.window || job.status === 'canceled') continue;
      const day = localDate(job.window.start);
      if (counts.has(day)) counts.set(day, (counts.get(day) ?? 0) + 1);
    }
    const series = days.map((d) => counts.get(d) ?? 0);
    return series.some((n) => n > 0) ? series : undefined;
  }, [enabled, calendar.data, days]);
}

/* A soft brand glow behind the two cards that matter most. */
const GLOW_ICE =
  "before:pointer-events-none before:absolute before:-top-14 before:-right-14 before:size-44 before:rounded-full before:bg-primary/14 before:blur-2xl before:content-['']";
const GLOW_SUNSET =
  "before:pointer-events-none before:absolute before:-top-14 before:-right-14 before:size-44 before:rounded-full before:bg-accent/18 before:blur-2xl before:content-['']";
const KPI = 'h-full w-full min-h-[9.5rem]';

function TodayBody({ data }: { data: OfficeDashboardDto | null }) {
  const t = useAppT();
  const p = usePlural();
  const f = useFormatters();
  const navigate = useNavigate();
  const loading = !data;
  const completed = data?.today.groups.find((g) => g.status === 'completed')?.jobs.length ?? 0;
  const owner = data?.payments ?? null;
  const trend = useJobsTrend(Boolean(data));
  const money = (v: number) => f.money(Math.round(v));

  return (
    <>
      <Stagger
        className={cn(
          'ias-kpi grid grid-cols-2 gap-3 lg:gap-4',
          owner ? 'md:grid-cols-3 2xl:grid-cols-6' : 'lg:grid-cols-4',
        )}
      >
        <StaggerItem className="min-w-0">
          <StatCard
            label={t('today.kpi.jobs')}
            value={<AnimatedNumber value={data?.today.total ?? 0} />}
            icon={Wrench}
            iconTone="ice"
            hint={data ? t('today.kpi.jobsHint', { done: completed, total: data.today.total }) : undefined}
            sparkline={trend}
            loading={loading}
            onClick={() => navigate('/schedule')}
            className={cn(KPI, GLOW_ICE)}
          />
        </StaggerItem>
        <StaggerItem className="min-w-0">
          <StatCard
            label={t('today.kpi.requests')}
            value={<AnimatedNumber value={data?.serviceRequests.newCount ?? 0} />}
            icon={Inbox}
            iconTone="sunset"
            hint={t('today.kpi.requestsHint')}
            loading={loading}
            onClick={() => navigate('/requests')}
            className={KPI}
          />
        </StaggerItem>
        <StaggerItem className="min-w-0">
          <StatCard
            label={t('today.kpi.estimates')}
            value={<AnimatedNumber value={data?.estimatesAwaitingCustomer.count ?? 0} />}
            icon={FileText}
            iconTone="violet"
            hint={t('today.kpi.estimatesHint')}
            loading={loading}
            onClick={() => navigate('/estimates')}
            className={KPI}
          />
        </StaggerItem>
        <StaggerItem className="min-w-0">
          <StatCard
            label={t('today.kpi.unpaid')}
            value={<AnimatedNumber value={data?.unpaidInvoices.balanceCents ?? 0} format={money} />}
            icon={CircleDollarSign}
            iconTone="gold"
            hint={data ? p('today.kpi.unpaidHint', data.unpaidInvoices.count) : undefined}
            loading={loading}
            onClick={() => navigate('/invoices?unpaid=1')}
            className={cn(KPI, (data?.unpaidInvoices.balanceCents ?? 0) > 0 && GLOW_SUNSET)}
          />
        </StaggerItem>
        {owner ? (
          <>
            <StaggerItem className="min-w-0">
              <StatCard
                label={t('today.kpi.collectedToday')}
                value={<AnimatedNumber value={owner.collectedTodayCents} format={money} />}
                icon={Wallet}
                iconTone="mint"
                hint={t('today.kpi.ownerOnly')}
                onClick={() => navigate('/reports')}
                className={KPI}
              />
            </StaggerItem>
            <StaggerItem className="min-w-0">
              <StatCard
                label={t('today.kpi.collectedMonth')}
                value={<AnimatedNumber value={owner.collectedThisMonthCents} format={money} />}
                icon={PiggyBank}
                iconTone="indigo"
                hint={t('today.kpi.ownerOnly')}
                onClick={() => navigate('/reports')}
                className={KPI}
              />
            </StaggerItem>
          </>
        ) : null}
      </Stagger>

      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <TodayJobs data={data} />
        <Stagger as="aside" delay={0.15} className="grid grid-cols-[minmax(0,1fr)] content-start gap-6 md:grid-cols-2 xl:grid-cols-1">
          <AttentionCard data={data} />
          <RequestsCard data={data} />
          <RegistrationsCard data={data} />
          <EstimatesCard data={data} />
        </Stagger>
      </div>
    </>
  );
}

/** Footer link of a section card: a comfortable 44 px target that doesn't change the footer's height. */
function FooterLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="-my-2.5 inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline">
      {children}
    </Link>
  );
}

/** List titles that may be long (what the customer wrote): two lines instead of a cut. */
function TwoLines({ children }: { children: ReactNode }) {
  return <span className="line-clamp-2 block leading-snug whitespace-normal">{children}</span>;
}

function TodayJobs({ data }: { data: OfficeDashboardDto | null }) {
  const t = useAppT();
  const p = usePlural();
  const [mode, setMode] = useState<'status' | 'technician'>('status');

  const byTechnician = useMemo(() => {
    if (!data) return [];
    const map = new Map<string, { id: string; name: string; color: string; jobs: JobSummaryDto[] }>();
    const unassigned: JobSummaryDto[] = [];
    for (const group of data.today.groups)
      for (const job of group.jobs) {
        if (!job.technicians.length) unassigned.push(job);
        for (const tech of job.technicians) {
          const entry = map.get(tech.id) ?? { id: tech.id, name: tech.name, color: tech.color, jobs: [] };
          entry.jobs.push(job);
          map.set(tech.id, entry);
        }
      }
    const sorted = [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of sorted)
      entry.jobs.sort((a, b) => (a.window?.start ?? '').localeCompare(b.window?.start ?? ''));
    return [...sorted, ...(unassigned.length ? [{ id: '', name: t('jobs.unassigned'), color: '', jobs: unassigned }] : [])];
  }, [data, t]);

  const groups = data ? DASHBOARD_STATUS_ORDER.map((s) => data.today.groups.find((g) => g.status === s)).filter((g) => g && g.jobs.length) : [];

  return (
    <section aria-labelledby="today-jobs" className="min-w-0">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 id="today-jobs" className="font-display text-heading font-normal">
          {t('today.jobsTitle')}
        </h2>
        <div className="flex items-center gap-3">
          <SegmentedControl
            aria-label={t('today.groupBy')}
            size="sm"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'status', label: t('today.byStatus') },
              { value: 'technician', label: t('today.byTechnician') },
            ]}
          />
          <Link to="/schedule" className="hidden min-h-11 items-center text-sm font-semibold text-primary hover:underline sm:inline-flex">
            {t('today.openSchedule')}
          </Link>
        </div>
      </div>
      {!data ? (
        <Card padding="none" className="divide-y divide-border">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex min-h-[68px] items-center gap-4 px-5 py-4">
              <Skeleton className="h-4 w-20" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
              </div>
              <Skeleton className="h-6 w-20 rounded-pill" />
            </div>
          ))}
        </Card>
      ) : data.today.total === 0 ? (
        <Card>
          <EmptyState
            icon={CalendarPlus}
            title={t('today.noJobs')}
            description={t('today.noJobsBody')}
            action={<LinkButton to="/jobs/new">{t('jobs.new')}</LinkButton>}
          />
        </Card>
      ) : mode === 'status' ? (
        // minmax(0,1fr): a long job title truncates inside its card instead of widening the page on phones.
        <Stagger key="status" className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {groups.map((group) => (
            <StaggerItem key={group!.status}>
              <Card padding="none" className="overflow-hidden">
                <div className="flex items-center justify-between gap-3 border-b border-border bg-surface-2/40 px-4 py-2.5 sm:px-5">
                  <StatusPill kind="job" status={group!.status} size="sm" />
                  <span className="text-caption text-subtle tabular-nums">{p('today.jobCount', group!.jobs.length)}</span>
                </div>
                <div className="divide-y divide-border">
                  {group!.jobs.map((job) => (
                    <JobRow key={job.id} job={job} hideStatus />
                  ))}
                </div>
              </Card>
            </StaggerItem>
          ))}
        </Stagger>
      ) : (
        <Stagger key="technician" className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {byTechnician.map((tech) => (
            <StaggerItem key={tech.id || 'unassigned'}>
              <Card padding="none" className="overflow-hidden">
                <div className="flex items-center gap-3 border-b border-border bg-surface-2/40 px-4 py-2.5 sm:px-5">
                  {tech.id ? (
                    <Avatar name={tech.name} size="sm" color={techColor(tech.color)} decorative />
                  ) : (
                    <span className="grid size-8 place-items-center rounded-full bg-warning/14 text-warning">
                      <UserX aria-hidden className="size-4" />
                    </span>
                  )}
                  <span className="font-semibold">{tech.name}</span>
                  <span className="ml-auto text-caption text-subtle tabular-nums">{p('today.jobCount', tech.jobs.length)}</span>
                </div>
                <div className="divide-y divide-border">
                  {tech.jobs.map((job) => (
                    <JobRow key={job.id} job={job} />
                  ))}
                </div>
              </Card>
            </StaggerItem>
          ))}
        </Stagger>
      )}
    </section>
  );
}

function AttentionCard({ data }: { data: OfficeDashboardDto | null }) {
  const t = useAppT();
  const f = useFormatters();
  if (!data) return <SectionCard.Skeleton />;
  const items = [
    ...data.unassigned.jobs.map((job) => ({ job, reason: 'unassigned' as const })),
    ...data.unscheduled.jobs.map((job) => ({ job, reason: 'unscheduled' as const })),
  ].slice(0, 6);
  const total = data.unassigned.count + data.unscheduled.count;
  // The card shows six at most (and the API sends ten): the rest is one tap away in Jobs.
  const viewAll = data.unassigned.count ? '/jobs?filter=open' : '/jobs?filter=unscheduled';
  return (
    <StaggerItem>
      <SectionCard
        title={t('today.attention')}
        action={
          total ? (
            <Badge tone="warning" icon={AlertTriangle}>
              {total}
            </Badge>
          ) : null
        }
        footer={total ? <FooterLink to={viewAll}>{t('common.viewAll')}</FooterLink> : undefined}
      >
        {items.length ? (
          <List variant="plain">
            {items.map(({ job, reason }) => (
              <LinkListItem
                key={`${reason}-${job.id}`}
                to={`/jobs/${job.id}`}
                leading={
                  <span className="grid size-10 place-items-center rounded-[12px] bg-warning/14 text-warning">
                    {reason === 'unassigned' ? <UserX aria-hidden className="size-5" /> : <CalendarPlus aria-hidden className="size-5" />}
                  </span>
                }
                title={job.summary}
                subtitle={`${job.customer.displayName} · ${
                  reason === 'unassigned' && job.window ? f.window(job.window.start, job.window.end) : t(`today.reason.${reason}`)
                }`}
              />
            ))}
          </List>
        ) : (
          <p className="px-5 pb-5 text-sm text-muted">{t('today.allClear')}</p>
        )}
      </SectionCard>
    </StaggerItem>
  );
}

function RequestsCard({ data }: { data: OfficeDashboardDto | null }) {
  const t = useAppT();
  const f = useFormatters();
  if (!data) return <SectionCard.Skeleton />;
  return (
    <StaggerItem>
      <SectionCard
        title={t('today.requests')}
        action={
          data.serviceRequests.newCount ? (
            <Badge tone="accent" dot="pulse">
              {t('today.newCount', { count: data.serviceRequests.newCount })}
            </Badge>
          ) : null
        }
        footer={<FooterLink to="/requests">{t('common.viewAll')}</FooterLink>}
      >
        {data.serviceRequests.latest.length ? (
          <List variant="plain">
            {data.serviceRequests.latest.slice(0, 4).map((r) => (
              <LinkListItem
                key={r.id}
                to={`/requests/${r.id}`}
                leading={
                  <span className="grid size-10 place-items-center rounded-[12px] bg-accent/14 text-accent">
                    <Inbox aria-hidden className="size-5" />
                  </span>
                }
                title={<TwoLines>{r.description}</TwoLines>}
                subtitle={<TwoLines>{`${r.customerName} · ${f.relative(r.createdAt)}`}</TwoLines>}
                meta={<Badge size="sm">{t(`request.kind.${r.kind}`)}</Badge>}
              />
            ))}
          </List>
        ) : (
          <p className="px-5 pb-5 text-sm text-muted">{t('today.noRequests')}</p>
        )}
      </SectionCard>
    </StaggerItem>
  );
}

function RegistrationsCard({ data }: { data: OfficeDashboardDto | null }) {
  const t = useAppT();
  const f = useFormatters();
  if (!data || !data.pendingRegistrations.count) return null;
  return (
    <StaggerItem>
      <SectionCard
        title={t('today.signups')}
        action={<Badge tone="primary">{data.pendingRegistrations.count}</Badge>}
        footer={<FooterLink to="/registrations">{t('common.viewAll')}</FooterLink>}
      >
        <List variant="plain">
          {data.pendingRegistrations.latest.slice(0, 3).map((r) => (
            <LinkListItem
              key={r.id}
              to="/registrations"
              leading={<Avatar name={r.name} size="md" decorative />}
              title={r.name}
              subtitle={f.relative(r.createdAt)}
              meta={
                <span className="inline-flex items-center gap-1 text-caption font-semibold text-primary">
                  <UserCheck aria-hidden className="size-4" />
                  {t('today.review')}
                </span>
              }
            />
          ))}
        </List>
      </SectionCard>
    </StaggerItem>
  );
}

function EstimatesCard({ data }: { data: OfficeDashboardDto | null }) {
  const t = useAppT();
  const f = useFormatters();
  if (!data) return <SectionCard.Skeleton />;
  if (!data.estimatesAwaitingCustomer.count) return null;
  return (
    <StaggerItem>
      <SectionCard
        title={t('today.estimatesWaiting')}
        action={<Badge tone="violet">{data.estimatesAwaitingCustomer.count}</Badge>}
        footer={<FooterLink to="/estimates">{t('common.viewAll')}</FooterLink>}
      >
        <List variant="plain">
          {data.estimatesAwaitingCustomer.latest.slice(0, 4).map((e) => (
            <LinkListItem
              key={e.id}
              to={`/estimates/${e.id}`}
              leading={
                <span className="grid size-10 place-items-center rounded-[12px] bg-violet/14 text-violet">
                  <FileText aria-hidden className="size-5" />
                </span>
              }
              title={<TwoLines>{e.title}</TwoLines>}
              subtitle={<TwoLines>{`${e.displayNumber} · ${e.customerName}${e.sentAt ? ` · ${f.relative(e.sentAt)}` : ''}`}</TwoLines>}
              meta={<StatusPill kind="estimate" status={e.status} size="sm" />}
            />
          ))}
        </List>
      </SectionCard>
    </StaggerItem>
  );
}
