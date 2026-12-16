import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ChevronRight, FilePlus2, FileSignature } from 'lucide-react';
import {
  ESTIMATE_STATUSES,
  estimateListAmount,
  type EstimateStatus,
  type EstimateSummaryDto,
} from '@ias/shared';
import {
  Button,
  EmptyState,
  InfiniteList,
  MoneyText,
  PageHeader,
  SearchInput,
  Skeleton,
  StatusPill,
  cn,
  useFormatters,
} from '@ias/ui';
import { useRememberedParams } from '../../../lib/prefs';
import { useEstimateList, useIsTechnician } from '../api';
import { CreateEstimateSheet } from '../components/CreateEstimateSheet';
import { useEstimatesT } from '../i18n';
import { usePageTitle } from '../../../lib/title';

type Filter = 'all' | 'open' | EstimateStatus;

const FILTERS: Filter[] = ['all', 'open', ...ESTIMATE_STATUSES];

function statusesFor(filter: Filter): EstimateStatus[] | undefined {
  if (filter === 'all') return undefined;
  if (filter === 'open') return ['draft', 'sent', 'viewed'];
  return [filter];
}

function EstimateRow({ estimate }: { estimate: EstimateSummaryDto }) {
  const amount = estimateListAmount(estimate);
  const t = useEstimatesT();
  const f = useFormatters();
  const when = estimate.signedAt
    ? t('estimates.list.signed', { date: f.date(estimate.signedAt, 'medium') })
    : estimate.sentAt
      ? t('estimates.list.sent', { date: f.date(estimate.sentAt, 'medium') })
      : t('estimates.list.created', { date: f.date(estimate.createdAt, 'medium') });
  return (
    <Link
      to={`/estimates/${estimate.id}`}
      className="group flex items-center gap-3 rounded-xl border border-border bg-surface-1 p-4 shadow-card transition-[border-color,transform] duration-200 hover:border-primary/45"
    >
      <span className="hidden size-11 shrink-0 place-items-center rounded-lg bg-primary/12 text-primary sm:grid">
        <FileSignature aria-hidden className="size-5.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-caption font-semibold text-subtle tabular-nums">
            {estimate.numberLabel}
          </span>
          <StatusPill kind="estimate" status={estimate.status} size="sm" />
        </span>
        <span className="mt-1 line-clamp-2 text-[0.9375rem] leading-snug font-bold text-fg">
          {estimate.title}
        </span>
        <span className="line-clamp-2 text-sm leading-snug text-muted">
          {estimate.customerName}
          {estimate.jobNumber ? ` · J-${estimate.jobNumber}` : ''} · {when}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end">
        {/* The same amount the estimate shows (fees, membership discounts and tax included); a
            subtotal only when no total is known, and then it says so. */}
        {amount.subtotal || amount.from ? (
          <span className="text-caption text-subtle">
            {t(
              amount.subtotal
                ? amount.from
                  ? 'estimates.list.subtotalFrom'
                  : 'estimates.list.subtotal'
                : 'estimates.list.from',
            )}
          </span>
        ) : null}
        <MoneyText cents={amount.cents} strong />
        <span className="text-caption text-subtle">
          {t(estimate.optionCount === 1 ? 'estimates.list.optionsOne' : 'estimates.list.options', {
            count: estimate.optionCount,
          })}
        </span>
      </span>
      <ChevronRight
        aria-hidden
        className="size-5 shrink-0 text-subtle transition-transform group-hover:translate-x-0.5"
      />
    </Link>
  );
}

/** All estimates (office) or the technician's own, with status filters and search. */
export function EstimatesListPage() {
  const t = useEstimatesT();
  usePageTitle(t('estimates.title'));
  useRememberedParams('estimates', ['status']);
  const [params, setParams] = useSearchParams();
  const technician = useIsTechnician();
  const [creating, setCreating] = useState(false);
  const filter = (
    FILTERS.includes(params.get('status') as Filter) ? params.get('status') : 'open'
  ) as Filter;
  const q = params.get('q') ?? '';
  const list = useEstimateList({ status: statusesFor(filter), q });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  const setParam = (key: string, value: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col">
      <PageHeader
        title={t('estimates.title')}
        subtitle={technician ? t('estimates.list.subtitleTech') : t('estimates.list.subtitle')}
        actions={
          technician ? undefined : (
            <Button iconLeft={<FilePlus2 aria-hidden />} onClick={() => setCreating(true)}>
              {t('estimates.list.new')}
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-col gap-3">
        <SearchInput
          label={t('estimates.list.search')}
          placeholder={t('estimates.list.searchPlaceholder')}
          defaultValue={q}
          onSearch={(value) => setParam('q', value.trim() || null)}
          loading={list.isFetching && !list.isFetchingNextPage}
        />
        <div
          className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0"
          role="group"
          aria-label={t('estimates.list.filter')}
        >
          {FILTERS.map((value) => {
            const active = value === filter;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                onClick={() => setParam('status', value === 'open' ? null : value)}
                className={cn(
                  'h-11 shrink-0 rounded-pill border px-4 text-sm font-semibold transition-colors',
                  active
                    ? 'border-primary bg-primary/14 text-primary'
                    : 'border-border-strong/60 bg-surface-1 text-muted hover:text-fg',
                )}
              >
                {value === 'all'
                  ? t('estimates.list.all')
                  : value === 'open'
                    ? t('estimates.list.open')
                    : t(`status.estimate.${value}`)}
              </button>
            );
          })}
        </div>
      </div>
      <InfiniteList
        items={items}
        getKey={(e) => e.id}
        renderItem={(e) => <EstimateRow estimate={e} />}
        hasMore={Boolean(list.hasNextPage)}
        onLoadMore={() => void list.fetchNextPage()}
        loading={list.isPending || list.isFetchingNextPage}
        error={list.isError}
        onRetry={() => void list.refetch()}
        className="flex flex-col gap-2.5"
        skeleton={
          <div className="flex flex-col gap-2.5">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-24 rounded-xl" />
            ))}
          </div>
        }
        empty={
          <EmptyState
            icon={<FileSignature aria-hidden />}
            title={q ? t('estimates.list.noMatches') : t('estimates.list.empty')}
            description={technician ? t('estimates.list.emptyTech') : t('estimates.list.emptyHint')}
          />
        }
      />
      <CreateEstimateSheet open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}
