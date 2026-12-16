import { useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Receipt } from 'lucide-react';
import {
  Badge,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  LoadMore,
  MoneyText,
  PageHeader,
  SearchInput,
  StatusPill,
  Tab,
  TabList,
  Tabs,
  cn,
  useFormatters,
  type DataTableColumn,
} from '@ias/ui';
import type { InvoiceStatus, InvoiceSummaryDto } from '@ias/shared';
import { useInvoiceList, type InvoiceFilters } from '../../api/invoices';
import { AGING_BUCKETS, agingSummary, daysOverdue, type AgingBucket } from '../../lib/money';
import { useRememberedParams } from '../../lib/prefs';
import { todayLocal } from '../../lib/time';
import { usePageTitle } from '../../lib/title';
import { useAppT, usePlural } from '../../i18n';

const TABS = ['unpaid', 'all', 'draft', 'paid', 'void'] as const;
type InvoiceTab = (typeof TABS)[number];

function filtersFor(tab: InvoiceTab): InvoiceFilters {
  if (tab === 'unpaid') return { unpaid: true };
  if (tab === 'all') return {};
  return { status: tab as InvoiceStatus };
}

const AGING_TONE: Record<AgingBucket, string> = {
  current: 'bg-primary',
  '1_30': 'bg-warning',
  '31_60': 'bg-accent',
  '61_90': 'bg-danger/80',
  '90_plus': 'bg-danger',
};

export function InvoicesPage() {
  const t = useAppT();
  const p = usePlural();
  const f = useFormatters();
  const navigate = useNavigate();
  usePageTitle(t('nav.invoices'));
  useRememberedParams('invoices', ['tab']);
  const [params, setParams] = useSearchParams();
  const tab: InvoiceTab = params.get('unpaid') ? 'unpaid' : ((TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as InvoiceTab) : 'unpaid');
  const q = params.get('q') ?? '';
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    next.delete('unpaid');
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  const list = useInvoiceList({ ...filtersFor(tab), q: q || undefined });
  const today = todayLocal();
  const aging = useMemo(() => (tab === 'unpaid' ? agingSummary(list.items, today) : null), [tab, list.items, today]);
  const totalUnpaid = aging ? AGING_BUCKETS.reduce((sum, b) => sum + aging[b].balanceCents, 0) : 0;

  const columns: DataTableColumn<InvoiceSummaryDto>[] = [
    {
      id: 'number',
      header: t('invoices.col.number'),
      mobile: 'title',
      sortValue: (r) => r.number,
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-semibold text-fg">{r.numberLabel}</span>
          {r.jobNumber ? <span className="font-mono text-micro text-subtle">J-{r.jobNumber}</span> : null}
        </span>
      ),
    },
    { id: 'customer', header: t('common.customer'), mobile: 'subtitle', sortValue: (r) => r.customerName, cell: (r) => <span className="truncate">{r.customerName}</span> },
    {
      id: 'issued',
      header: t('invoices.col.issued'),
      sortValue: (r) => (r.issuedAt ? new Date(r.issuedAt) : null),
      cell: (r) => <span className="tabular-nums text-muted">{r.issuedAt ? f.date(r.issuedAt, 'medium') : '—'}</span>,
    },
    {
      id: 'due',
      header: t('invoices.col.due'),
      sortValue: (r) => (r.dueAt ? new Date(r.dueAt) : null),
      cell: (r) => {
        const days = r.balanceCents > 0 && r.status !== 'void' && r.status !== 'draft' ? daysOverdue(r, today) : 0;
        return (
          <span className="flex flex-col">
            <span className="tabular-nums text-muted">{r.dueAt ? f.date(r.dueAt, 'medium') : '—'}</span>
            {days > 0 ? <span className="text-caption font-semibold text-danger">{p('invoices.daysOverdue', days)}</span> : null}
          </span>
        );
      },
    },
    { id: 'status', header: t('common.status'), mobile: 'meta', cell: (r) => <StatusPill kind="invoice" status={r.status} size="sm" /> },
    { id: 'total', header: t('common.total'), align: 'right', sortValue: (r) => r.totalCents, cell: (r) => <MoneyText cents={r.totalCents} /> },
    {
      id: 'balance',
      header: t('common.balance'),
      align: 'right',
      sortValue: (r) => r.balanceCents,
      cell: (r) => <MoneyText cents={r.balanceCents} strong tone={r.balanceCents > 0 ? 'accent' : 'muted'} />,
    },
  ];

  return (
    <>
      <PageHeader title={t('nav.invoices')} subtitle={t('invoices.subtitle')}>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
          <Tabs value={tab} onValueChange={(v) => set({ tab: v === 'unpaid' ? null : v })} variant="pill">
            <TabList aria-label={t('common.status')}>
              {TABS.map((key) => (
                <Tab key={key} value={key}>
                  {t(`invoices.tab.${key}`)}
                </Tab>
              ))}
            </TabList>
          </Tabs>
          <SearchInput
            className="sm:max-w-md"
            label={t('common.search')}
            placeholder={t('invoices.search')}
            defaultValue={q}
            onSearch={(v) => set({ q: v || null })}
            loading={list.isFetching && !list.isFetchingNextPage}
          />
        </div>
      </PageHeader>

      {aging && totalUnpaid > 0 ? (
        <Card padding="md" className="mb-5">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="text-caption text-subtle">{t('invoices.agingTitle')}</div>
              <MoneyText cents={totalUnpaid} size="xl" strong />
            </div>
            <span className="text-caption text-subtle">
              {list.hasNextPage ? t('invoices.agingPartial', { count: list.items.length }) : t('invoices.agingLoaded')}
            </span>
          </div>
          <div className="flex h-3 w-full overflow-hidden rounded-pill bg-surface-3" role="img" aria-label={t('invoices.agingTitle')}>
            {AGING_BUCKETS.map((b) =>
              aging[b].balanceCents ? (
                <span key={b} className={cn('h-full', AGING_TONE[b])} style={{ width: `${(aging[b].balanceCents / totalUnpaid) * 100}%` }} />
              ) : null,
            )}
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {AGING_BUCKETS.map((b) => (
              <div key={b} className="flex items-start gap-2">
                <span aria-hidden className={cn('mt-1.5 size-2.5 shrink-0 rounded-full', AGING_TONE[b])} />
                <div>
                  <dt className="text-caption text-subtle">{t(`invoices.aging.${b}`)}</dt>
                  <dd className="font-semibold tabular-nums">{f.money(aging[b].balanceCents)}</dd>
                  <dd className="text-caption text-subtle">{p('invoices.count', aging[b].count)}</dd>
                </div>
              </div>
            ))}
          </dl>
        </Card>
      ) : null}

      {list.isError && !list.data ? (
        <ErrorState onRetry={() => void list.refetch()} />
      ) : (
        <>
          <DataTable
            caption={t('nav.invoices')}
            columns={columns}
            rows={list.items}
            getRowKey={(r) => r.id}
            onRowClick={(r) => navigate(`/invoices/${r.id}`)}
            loading={list.isLoading}
            cardsBelow="lg"
            className="ias-table-sticky"
            empty={<EmptyState icon={Receipt} title={tab === 'unpaid' ? t('invoices.allPaid') : t('invoices.empty')} description={tab === 'unpaid' ? t('invoices.allPaidBody') : undefined} />}
          />
          {list.items.length > 0 ? (
            <LoadMore className="mt-4" hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onLoadMore={() => void list.fetchNextPage()} shown={list.items.length} />
          ) : null}
        </>
      )}
      {tab === 'unpaid' && list.items.some((i) => i.overdue) ? (
        <p className="mt-3 text-caption text-subtle">
          <Badge tone="danger" size="sm">
            {t('invoices.overdue')}
          </Badge>{' '}
          {t('invoices.overdueHint')}
        </p>
      ) : null}
    </>
  );
}
