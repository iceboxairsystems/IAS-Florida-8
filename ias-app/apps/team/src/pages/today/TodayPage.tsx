import { useMemo, useState } from 'react';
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
  useFormatters,
} from '@ias/ui';
import { DASHBOARD_STATUS_ORDER, type JobSummaryDto, type OfficeDashboardDto } from '@ias/shared';
import { officeDashboard, useDashboard } from '../../api/dashboard';
import { useWho } from '../../auth/AuthProvider';
import { hasPermission } from '../../auth/logic';
import { JobRow } from '../../components/JobRow';
import { LinkButton } from '../../components/LinkButton';
import { LinkListItem } from '../../components/LinkListItem';
import { SectionCard } from '../../components/SectionCard';
import { techColor } from '../../lib/colors';
import { greetingPeriod } from '../../lib/time';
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
            <>
              <LinkButton to="/schedule" variant="outline" iconLeft={<CalendarPlus aria-hidden />}>
                {t('today.scheduleVisit')}
              </LinkButton>
              <LinkButton to="/jobs/new" iconLeft={<Plus aria-hidden />}>
                {t('jobs.new')}
              </LinkButton>
            </>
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
  const t = useAppT();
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

function TodayBody({ data }: { data: OfficeDashboardDto | null }) {
  const t = useAppT();
  const p = usePlural();
  const f = useFormatters();
  const navigate = useNavigate();
  const loading = !data;
  const completed = data?.today.groups.find((g) => g.status === 'completed')?.jobs.length ?? 0;
  const owner = data?.payments ?? null;

  return (
    <>
      <div className={owner ? 'grid grid-cols-2 gap-3 md:grid-cols-3 lg:gap-4' : 'grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4'}>
        <StatCard
          label={t('today.kpi.jobs')}
          value={data?.today.total ?? 0}
          icon={Wrench}
          iconTone="ice"
          hint={data ? t('today.kpi.jobsHint', { done: completed, total: data.today.total }) : undefined}
          loading={loading}
          onClick={() => navigate('/schedule')}
        />
        <StatCard
          label={t('today.kpi.requests')}
          value={data?.serviceRequests.newCount ?? 0}
          icon={Inbox}
          iconTone="sunset"
          hint={data ? p('today.kpi.requestsHint', data.pendingRegistrations.count) : undefined}
          loading={loading}
          onClick={() => navigate('/requests')}
        />
        <StatCard
          label={t('today.kpi.estimates')}
          value={data?.estimatesAwaitingCustomer.count ?? 0}
          icon={FileText}
          iconTone="violet"
          hint={t('today.kpi.estimatesHint')}
          loading={loading}
          onClick={() => navigate('/estimates')}
        />
        <StatCard
          label={t('today.kpi.unpaid')}
          value={f.money(data?.unpaidInvoices.balanceCents ?? 0)}
          icon={CircleDollarSign}
          iconTone="gold"
          hint={data ? p('today.kpi.unpaidHint', data.unpaidInvoices.count) : undefined}
          loading={loading}
          onClick={() => navigate('/invoices?unpaid=1')}
        />
        {owner ? (
          <>
            <StatCard
              label={t('today.kpi.collectedToday')}
              value={f.money(owner.collectedTodayCents)}
              icon={Wallet}
              iconTone="mint"
              hint={t('common.ownerOnly')}
              onClick={() => navigate('/reports')}
            />
            <StatCard
              label={t('today.kpi.collectedMonth')}
              value={f.money(owner.collectedThisMonthCents)}
              icon={PiggyBank}
              iconTone="indigo"
              hint={t('common.ownerOnly')}
              onClick={() => navigate('/reports')}
            />
          </>
        ) : null}
      </div>

      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <TodayJobs data={data} />
        <aside className="grid grid-cols-[minmax(0,1fr)] content-start gap-6 md:grid-cols-2 xl:grid-cols-1">
          <AttentionCard data={data} />
          <RequestsCard data={data} />
          <RegistrationsCard data={data} />
          <EstimatesCard data={data} />
        </aside>
      </div>
    </>
  );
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
          <Link to="/schedule" className="hidden text-sm font-semibold text-primary hover:underline sm:inline">
            {t('today.openSchedule')}
          </Link>
        </div>
      </div>
      {!data ? (
        <Card padding="none" className="divide-y divide-border">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex items-center gap-4 px-5 py-4">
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
        <div className="grid gap-4">
          {groups.map((group) => (
            <Card key={group!.status} padding="none" className="overflow-hidden">
              <div className="flex items-center justify-between gap-3 border-b border-border bg-surface-2/40 px-4 py-2.5 sm:px-5">
                <StatusPill kind="job" status={group!.status} size="sm" />
                <span className="text-caption text-subtle tabular-nums">{p('today.jobCount', group!.jobs.length)}</span>
              </div>
              <div className="divide-y divide-border">
                {group!.jobs.map((job) => (
                  <JobRow key={job.id} job={job} />
                ))}
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <div className="grid gap-4">
          {byTechnician.map((tech) => (
            <Card key={tech.id || 'unassigned'} padding="none" className="overflow-hidden">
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
          ))}
        </div>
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
  return (
    <SectionCard
      title={t('today.attention')}
      action={
        data.unassigned.count + data.unscheduled.count ? (
          <Badge tone="warning" icon={AlertTriangle}>
            {data.unassigned.count + data.unscheduled.count}
          </Badge>
        ) : null
      }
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
  );
}

function RequestsCard({ data }: { data: OfficeDashboardDto | null }) {
  const t = useAppT();
  const f = useFormatters();
  if (!data) return <SectionCard.Skeleton />;
  return (
    <SectionCard
      title={t('today.requests')}
      action={
        data.serviceRequests.newCount ? (
          <Badge tone="accent" dot="pulse">
            {t('today.newCount', { count: data.serviceRequests.newCount })}
          </Badge>
        ) : null
      }
      footer={<Link to="/requests" className="text-sm font-semibold text-primary hover:underline">{t('common.viewAll')}</Link>}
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
              title={r.description}
              subtitle={`${r.customerName} · ${f.relative(r.createdAt)}`}
              meta={<Badge size="sm">{t(`request.kind.${r.kind}`)}</Badge>}
            />
          ))}
        </List>
      ) : (
        <p className="px-5 pb-5 text-sm text-muted">{t('today.noRequests')}</p>
      )}
    </SectionCard>
  );
}

function RegistrationsCard({ data }: { data: OfficeDashboardDto | null }) {
  const t = useAppT();
  const f = useFormatters();
  if (!data || !data.pendingRegistrations.count) return null;
  return (
    <SectionCard
      title={t('today.signups')}
      action={<Badge tone="primary">{data.pendingRegistrations.count}</Badge>}
      footer={<Link to="/registrations" className="text-sm font-semibold text-primary hover:underline">{t('common.viewAll')}</Link>}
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
  );
}

function EstimatesCard({ data }: { data: OfficeDashboardDto | null }) {
  const t = useAppT();
  const f = useFormatters();
  if (!data) return <SectionCard.Skeleton />;
  if (!data.estimatesAwaitingCustomer.count) return null;
  return (
    <SectionCard
      title={t('today.estimatesWaiting')}
      action={<Badge tone="violet">{data.estimatesAwaitingCustomer.count}</Badge>}
      footer={<Link to="/estimates" className="text-sm font-semibold text-primary hover:underline">{t('common.viewAll')}</Link>}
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
            title={e.title}
            subtitle={`${e.displayNumber} · ${e.customerName}${e.sentAt ? ` · ${f.relative(e.sentAt)}` : ''}`}
            meta={<StatusPill kind="estimate" status={e.status} size="sm" />}
          />
        ))}
      </List>
    </SectionCard>
  );
}
