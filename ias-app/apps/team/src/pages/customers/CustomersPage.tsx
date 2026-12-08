import { useNavigate, useSearchParams } from 'react-router';
import { Building2, FileUp, Home, Plus, Snowflake, Users } from 'lucide-react';
import {
  Avatar,
  Badge,
  DataTable,
  EmptyState,
  ErrorState,
  LoadMore,
  PageHeader,
  SearchInput,
  StatusPill,
  Switch,
  Tab,
  TabList,
  Tabs,
  useFormatters,
  type DataTableColumn,
} from '@ias/ui';
import type { CustomerListItemDto } from '@ias/shared';
import { useCustomerList } from '../../api/customers';
import { useWho } from '../../auth/AuthProvider';
import { hasPermission } from '../../auth/logic';
import { Highlight } from '../../components/Highlight';
import { LinkButton } from '../../components/LinkButton';
import { useRememberedParams } from '../../lib/prefs';
import { usePageTitle } from '../../lib/title';
import { useAppT } from '../../i18n';

export function CustomersPage() {
  const t = useAppT();
  const f = useFormatters();
  const who = useWho();
  const navigate = useNavigate();
  usePageTitle(t('nav.customers'));
  useRememberedParams('customers', ['type', 'members']);
  const [params, setParams] = useSearchParams();
  const type = (['residential', 'commercial'] as const).find((v) => v === params.get('type'));
  const q = params.get('q') ?? '';
  const members = params.get('members') === '1';
  const archived = params.get('archived') === '1';
  const set = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const list = useCustomerList({ q, type, hasMembership: members ? true : undefined, status: archived ? 'archived' : 'active' });

  const columns: DataTableColumn<CustomerListItemDto>[] = [
    {
      id: 'name',
      header: t('common.name'),
      mobile: 'title',
      sortValue: (c) => c.displayName,
      cell: (c) => (
        <span className="flex min-w-0 items-center gap-3">
          <span className="hidden md:inline-flex">
            <Avatar name={c.displayName} size="sm" decorative />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-semibold text-fg">
              <Highlight text={c.displayName} query={q} />
            </span>
            <span className="flex items-center gap-1 text-caption text-subtle">
              {c.type === 'commercial' ? <Building2 aria-hidden className="size-3.5" /> : <Home aria-hidden className="size-3.5" />}
              {t(c.type === 'commercial' ? 'common.commercial' : 'common.residential')}
              {c.language === 'es' ? ' · ES' : ''}
            </span>
          </span>
        </span>
      ),
    },
    {
      id: 'contact',
      header: t('customers.contact'),
      mobile: 'subtitle',
      cell: (c) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate tabular-nums">{c.phone ? f.phone(c.phone) : '—'}</span>
          {c.email ? (
            <span className="truncate text-caption text-subtle">
              <Highlight text={c.email} query={q} />
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'address',
      header: t('common.address'),
      wrap: true,
      cell: (c) =>
        c.primaryAddress ? (
          <span className="flex min-w-0 flex-col">
            <span className="line-clamp-2 leading-snug">{c.primaryAddress.line1}</span>
            <span className="truncate text-caption text-subtle">
              {c.primaryAddress.city}
              {c.propertyCount > 1 ? ` · ${t('customers.moreAddresses', { count: c.propertyCount - 1 })}` : ''}
            </span>
          </span>
        ) : (
          <span className="text-subtle">—</span>
        ),
    },
    {
      id: 'membership',
      header: t('nav.memberships'),
      mobile: 'meta',
      cell: (c) =>
        c.membership ? (
          <span className="inline-flex items-center gap-1.5">
            <Badge tone={c.membership.plan === 'glacier' ? 'accent' : 'primary'} icon={Snowflake} size="sm">
              {t(`membership.${c.membership.plan}`)}
            </Badge>
            {c.membership.status !== 'active' ? <StatusPill kind="membership" status={c.membership.status} size="sm" /> : null}
          </span>
        ) : null,
    },
    {
      id: 'created',
      header: t('customers.since'),
      align: 'right',
      sortValue: (c) => new Date(c.createdAt),
      cell: (c) => <span className="text-muted tabular-nums">{f.date(c.createdAt, 'medium')}</span>,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('nav.customers')}
        subtitle={t('customers.subtitle')}
        actions={
          <>
            {hasPermission(who, 'exports.run') && hasPermission(who, 'customers.write') ? (
              <LinkButton to="/customers/import" variant="outline" iconLeft={<FileUp aria-hidden />}>
                {t('customers.import')}
              </LinkButton>
            ) : null}
            {hasPermission(who, 'customers.write') ? (
              <LinkButton to="/customers/new" iconLeft={<Plus aria-hidden />}>
                {t('customers.new')}
              </LinkButton>
            ) : null}
          </>
        }
      >
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
          <Tabs value={type ?? 'all'} onValueChange={(v) => set('type', v === 'all' ? null : v)} variant="pill">
            <TabList aria-label={t('common.type')}>
              <Tab value="all">{t('common.all')}</Tab>
              <Tab value="residential">{t('customers.tabResidential')}</Tab>
              <Tab value="commercial">{t('customers.tabCommercial')}</Tab>
            </TabList>
          </Tabs>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <SearchInput
              className="sm:max-w-md sm:flex-1"
              label={t('common.search')}
              placeholder={t('customers.search')}
              defaultValue={q}
              onSearch={(v) => set('q', v || null)}
              loading={list.isFetching && !list.isFetchingNextPage}
            />
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              <Switch size="sm" label={t('customers.membersOnly')} checked={members} onCheckedChange={(v) => set('members', v ? '1' : null)} />
              <Switch size="sm" label={t('customers.showArchived')} checked={archived} onCheckedChange={(v) => set('archived', v ? '1' : null)} />
            </div>
          </div>
        </div>
      </PageHeader>
      {list.isError && !list.data ? (
        <ErrorState onRetry={() => void list.refetch()} />
      ) : (
        <>
          <DataTable
            caption={t('nav.customers')}
            columns={columns}
            rows={list.items}
            getRowKey={(c) => c.id}
            onRowClick={(c) => navigate(`/customers/${c.id}`)}
            loading={list.isLoading}
            className="ias-table-sticky"
            empty={
              <EmptyState
                icon={Users}
                title={q ? t('customers.noMatch', { q }) : t('customers.empty')}
                description={t('customers.emptyBody')}
                action={hasPermission(who, 'customers.write') ? <LinkButton to="/customers/new">{t('customers.new')}</LinkButton> : undefined}
              />
            }
          />
          {list.items.length > 0 ? (
            <LoadMore className="mt-4" hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onLoadMore={() => void list.fetchNextPage()} shown={list.items.length} />
          ) : null}
        </>
      )}
    </>
  );
}
