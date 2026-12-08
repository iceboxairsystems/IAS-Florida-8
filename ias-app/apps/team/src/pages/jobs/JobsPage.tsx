import { useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Plus, SearchX, Zap } from 'lucide-react';
import {
  AvatarGroup,
  Badge,
  DataTable,
  EmptyState,
  ErrorState,
  LoadMore,
  PageHeader,
  SearchInput,
  Select,
  StatusPill,
  Tab,
  TabList,
  Tabs,
  useFormatters,
  type DataTableColumn,
} from '@ias/ui';
import { OPEN_JOB_STATUSES, type JobStatus, type JobSummaryDto } from '@ias/shared';
import { useJobsInfinite, useTechnicians, type JobListFilters } from '../../api/jobs';
import { LinkButton } from '../../components/LinkButton';
import { techColor } from '../../lib/colors';
import { useRememberedParams } from '../../lib/prefs';
import { dayRange, todayLocal } from '../../lib/time';
import { usePageTitle } from '../../lib/title';
import { useAppT } from '../../i18n';

const FILTERS = ['open', 'today', 'unscheduled', 'completed', 'canceled', 'all'] as const;
type Filter = (typeof FILTERS)[number];

function filtersFor(filter: Filter): JobListFilters {
  switch (filter) {
    case 'open':
      return { status: [...OPEN_JOB_STATUSES] };
    case 'today':
      return dayRange(todayLocal());
    case 'unscheduled':
      return { status: ['unscheduled'] };
    case 'completed':
      return { status: ['completed'] };
    case 'canceled':
      return { status: ['canceled'] as JobStatus[] };
    default:
      return {};
  }
}

export function JobsPage() {
  const t = useAppT();
  const f = useFormatters();
  const navigate = useNavigate();
  usePageTitle(t('jobs.title'));
  useRememberedParams('jobs', ['filter', 'tech']);
  const [params, setParams] = useSearchParams();
  const filter = (FILTERS as readonly string[]).includes(params.get('filter') ?? '') ? (params.get('filter') as Filter) : 'open';
  const q = params.get('q') ?? '';
  const tech = params.get('tech') ?? '';
  const technicians = useTechnicians();

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const query = useJobsInfinite({ ...filtersFor(filter), q: q || undefined, technicianId: tech || undefined });
  const rows = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);

  const columns: DataTableColumn<JobSummaryDto>[] = [
    {
      id: 'job',
      header: t('jobs.col.job'),
      mobile: 'title',
      wrap: true,
      width: '30%',
      cell: (j) => (
        <span className="flex min-w-0 flex-col">
          <span className="flex items-center gap-1.5 font-semibold text-fg">
            {j.emergency ? <Zap aria-label={t('jobs.emergency')} className="size-4 shrink-0 fill-current text-highlight" /> : null}
            <span className="line-clamp-1">{j.summary}</span>
          </span>
          <span className="font-mono text-micro text-subtle">{j.displayNumber}</span>
        </span>
      ),
    },
    {
      id: 'customer',
      header: t('jobs.col.customer'),
      mobile: 'subtitle',
      cell: (j) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{j.customer.displayName}</span>
          <span className="truncate text-caption text-subtle">{j.property.city}</span>
        </span>
      ),
    },
    {
      id: 'when',
      header: t('jobs.col.when'),
      sortValue: (j) => (j.window ? new Date(j.window.start) : null),
      cell: (j) =>
        j.window ? (
          <span className="flex min-w-0 flex-col tabular-nums">
            <span className="whitespace-nowrap">{f.date(j.window.start, 'weekday')}</span>
            <span className="whitespace-nowrap text-caption text-subtle">{f.timeRange(j.window.start, j.window.end)}</span>
          </span>
        ) : (
          <span className="text-warning">{t('jobs.noDate')}</span>
        ),
    },
    {
      id: 'tech',
      header: t('jobs.col.technicians'),
      cell: (j) =>
        j.technicians.length ? (
          <span className="flex items-center gap-2">
            <AvatarGroup size="xs" max={3} people={j.technicians.map((x) => ({ id: x.id, name: x.name, color: techColor(x.color) }))} />
            <span className="truncate text-sm">{j.technicians.map((x) => x.firstName).join(', ')}</span>
          </span>
        ) : (
          <Badge tone="warning" size="sm">
            {t('jobs.unassigned')}
          </Badge>
        ),
    },
    { id: 'type', header: t('jobs.col.type'), mobile: 'hidden', cell: (j) => <span className="text-muted">{t(`jobs.type.${j.type}`)}</span> },
    {
      id: 'status',
      header: t('jobs.col.status'),
      mobile: 'meta',
      sortValue: (j) => j.status,
      cell: (j) => <StatusPill kind="job" status={j.status} size="sm" />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('jobs.title')}
        subtitle={t('jobs.subtitle')}
        actions={
          <LinkButton to="/jobs/new" iconLeft={<Plus aria-hidden />}>
            {t('jobs.new')}
          </LinkButton>
        }
      >
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
          <Tabs value={filter} onValueChange={(v) => set('filter', v === 'open' ? '' : v)} variant="pill">
            <TabList aria-label={t('common.filters')}>
              {FILTERS.map((key) => (
                <Tab key={key} value={key}>
                  {t(`jobs.filter.${key}`)}
                </Tab>
              ))}
            </TabList>
          </Tabs>
          <div className="flex flex-col gap-2 sm:flex-row">
            <SearchInput
              className="sm:max-w-md sm:flex-1"
              label={t('common.search')}
              placeholder={t('jobs.search')}
              defaultValue={q}
              onSearch={(value) => set('q', value)}
              loading={query.isFetching && !query.isFetchingNextPage}
            />
            <Select
              label={t('jobs.filter.technician')}
              hideLabel
              value={tech}
              onChange={(e) => set('tech', e.target.value)}
              options={[{ value: '', label: t('jobs.filter.anyTechnician') }, ...technicians.data.map((x) => ({ value: x.id, label: x.name }))]}
              wrapperClassName="sm:w-56"
            />
          </div>
        </div>
      </PageHeader>
      {query.isError && !query.data ? (
        <ErrorState onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : (
        <>
          <DataTable
            caption={t('jobs.title')}
            columns={columns}
            rows={rows}
            getRowKey={(j) => j.id}
            onRowClick={(j) => navigate(`/jobs/${j.id}`)}
            loading={query.isLoading}
            cardsBelow="lg"
            className="ias-table-sticky"
            empty={
              <EmptyState
                icon={SearchX}
                title={t('jobs.empty')}
                description={t('jobs.emptyBody')}
                action={<LinkButton to="/jobs/new">{t('jobs.new')}</LinkButton>}
              />
            }
          />
          {rows.length > 0 ? (
            <LoadMore
              className="mt-4"
              hasMore={Boolean(query.hasNextPage)}
              loading={query.isFetchingNextPage}
              onLoadMore={() => void query.fetchNextPage()}
              shown={rows.length}
            />
          ) : null}
        </>
      )}
    </>
  );
}
