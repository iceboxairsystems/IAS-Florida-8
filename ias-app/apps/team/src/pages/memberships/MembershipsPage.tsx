import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Building2, CalendarClock, CalendarPlus, ClipboardList, Snowflake, Sparkles } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Combobox,
  DataTable,
  DateInput,
  Dialog,
  EmptyState,
  ErrorState,
  Input,
  LoadMore,
  MoneyText,
  PageHeader,
  RadioCards,
  SegmentedControl,
  Select,
  Skeleton,
  StatusPill,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Textarea,
  useFormatters,
  useToast,
  type DataTableColumn,
} from '@ias/ui';
import {
  GLACIER_BILLING_INTERVALS,
  MEMBERSHIP_STATUSES,
  VISITS_PER_YEAR_OPTIONS,
  type CustomerListItemDto,
  type GlacierBillingInterval,
  type MaintenanceDueDto,
  type MembershipStatus,
  type TeamMembershipDto,
} from '@ias/shared';
import { searchCustomers, useCustomer, usePaymentMethods } from '../../api/customers';
import { useMaintenanceDue, useMembershipActions, useMembershipList } from '../../api/memberships';
import { useSettings } from '../../api/schedule';
import { useWho } from '../../auth/AuthProvider';
import { hasPermission } from '../../auth/logic';
import { LinkButton } from '../../components/LinkButton';
import { errorMessage } from '../../lib/errors';
import { parseCentsInput } from '../../lib/money';
import { usePageTitle } from '../../lib/title';
import { useAppT, useIntervalLabel, usePlural } from '../../i18n';

export function MembershipsPage() {
  const t = useAppT();
  const f = useFormatters();
  const navigate = useNavigate();
  const who = useWho();
  const intervalLabel = useIntervalLabel();
  usePageTitle(t('nav.memberships'));
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'due' ? 'due' : 'members';
  const plan = (['deep_freeze', 'glacier'] as const).find((p) => p === params.get('plan'));
  const status = (MEMBERSHIP_STATUSES as readonly string[]).includes(params.get('status') ?? '') ? (params.get('status') as MembershipStatus) : undefined;
  const newPlan = (['deep_freeze', 'glacier'] as const).find((p) => p === params.get('new')) ?? null;
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  const list = useMembershipList({ plan, status });
  const canManage = hasPermission(who, 'memberships.manage');

  const columns: DataTableColumn<TeamMembershipDto>[] = [
    {
      id: 'customer',
      header: t('common.customer'),
      mobile: 'title',
      sortValue: (m) => m.customerName,
      cell: (m) => (
        <span className="flex flex-col">
          <span className="font-semibold text-fg">{m.customerName}</span>
          {m.property ? <span className="text-caption text-subtle">{m.property.line1}, {m.property.city}</span> : null}
        </span>
      ),
    },
    {
      id: 'plan',
      header: t('memberships.plan'),
      mobile: 'subtitle',
      cell: (m) => (
        <Badge tone={m.plan === 'glacier' ? 'accent' : 'primary'} icon={m.plan === 'glacier' ? Building2 : Snowflake} size="sm">
          {t(`membership.${m.plan}`)}
        </Badge>
      ),
    },
    { id: 'status', header: t('common.status'), mobile: 'meta', cell: (m) => <StatusPill kind="membership" status={m.status} size="sm" /> },
    {
      id: 'price',
      header: t('memberships.price'),
      align: 'right',
      sortValue: (m) => m.priceCents,
      cell: (m) => (
        <span className="tabular-nums">
          <MoneyText cents={m.priceCents} strong />
          <span className="text-caption text-subtle"> / {intervalLabel(m.billingInterval)}</span>
        </span>
      ),
    },
    {
      id: 'next',
      header: t('memberships.nextVisit'),
      sortValue: (m) => m.nextMaintenanceDue,
      cell: (m) => <span className="tabular-nums text-muted">{m.nextMaintenanceDue ? f.date(`${m.nextMaintenanceDue}T17:00:00Z`, 'medium') : '—'}</span>,
    },
    {
      id: 'since',
      header: t('memberships.since'),
      sortValue: (m) => m.startedAt,
      cell: (m) => <span className="tabular-nums text-muted">{m.startedAt ? f.date(m.startedAt, 'medium') : t('status.membership.pending')}</span>,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('nav.memberships')}
        subtitle={t('memberships.subtitle')}
        actions={
          canManage ? (
            <div className="grid w-full gap-2.5 min-[400px]:grid-cols-2 sm:flex sm:w-auto">
              <Button variant="outline" iconLeft={<Building2 aria-hidden />} onClick={() => set({ new: 'glacier' })}>
                {t('memberships.newGlacier')}
              </Button>
              <Button iconLeft={<Snowflake aria-hidden />} onClick={() => set({ new: 'deep_freeze' })}>
                {t('memberships.newDeepFreeze')}
              </Button>
            </div>
          ) : null
        }
      />
      <Tabs value={tab} onValueChange={(v) => set({ tab: v === 'due' ? 'due' : null })}>
        <TabList aria-label={t('nav.memberships')} className="mb-5">
          <Tab value="members" icon={<Snowflake aria-hidden className="size-4" />}>
            {t('memberships.members')}
          </Tab>
          <Tab value="due" icon={<CalendarClock aria-hidden className="size-4" />}>
            {t('memberships.due')}
          </Tab>
        </TabList>
        <TabPanel value="members">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
            <SegmentedControl
              aria-label={t('memberships.plan')}
              value={plan ?? 'all'}
              onChange={(v) => set({ plan: v === 'all' ? null : v })}
              options={[
                { value: 'all', label: t('common.all') },
                { value: 'deep_freeze', label: t('membership.deep_freeze') },
                { value: 'glacier', label: t('membership.glacier') },
              ]}
            />
            <Select
              label={t('common.status')}
              hideLabel
              size="sm"
              value={status ?? ''}
              onChange={(e) => set({ status: e.target.value || null })}
              options={[{ value: '', label: t('memberships.anyStatus') }, ...MEMBERSHIP_STATUSES.map((s) => ({ value: s, label: t(`status.membership.${s}`) }))]}
              wrapperClassName="sm:w-52"
            />
          </div>
          {list.isError && !list.data ? (
            <ErrorState onRetry={() => void list.refetch()} />
          ) : (
            <>
              <DataTable
                caption={t('nav.memberships')}
                columns={columns}
                rows={list.items}
                getRowKey={(m) => m.id}
                onRowClick={(m) => navigate(`/memberships/${m.id}`)}
                loading={list.isLoading}
                empty={<EmptyState icon={Snowflake} title={t('memberships.empty')} description={t('memberships.emptyBody')} />}
              />
              {list.items.length > 0 ? (
                <LoadMore className="mt-4" hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onLoadMore={() => void list.fetchNextPage()} />
              ) : null}
            </>
          )}
        </TabPanel>
        <TabPanel value="due">
          <MaintenanceDue />
        </TabPanel>
      </Tabs>
      {newPlan === 'deep_freeze' ? <DeepFreezeDialog initialCustomerId={params.get('customer')} onClose={() => set({ new: null, customer: null })} /> : null}
      {newPlan === 'glacier' ? <GlacierDialog initialCustomerId={params.get('customer')} onClose={() => set({ new: null, customer: null })} /> : null}
    </>
  );
}

function MaintenanceDue() {
  const t = useAppT();
  const p = usePlural();
  const f = useFormatters();
  const [days, setDays] = useState('30');
  const due = useMaintenanceDue(Number(days));
  const jobLink = (d: MaintenanceDueDto) => {
    const q = new URLSearchParams({
      customer: d.customerId,
      type: d.plan === 'glacier' ? 'commercial_maintenance' : 'maintenance',
      membership: d.membershipId,
    });
    if (d.property) q.set('property', d.property.id);
    return `/jobs/new?${q.toString()}`;
  };
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{t('memberships.dueHint')}</p>
        <SegmentedControl
          aria-label={t('memberships.window')}
          size="sm"
          value={days}
          onChange={setDays}
          options={[
            { value: '14', label: t('memberships.days', { count: 14 }) },
            { value: '30', label: t('memberships.days', { count: 30 }) },
            { value: '60', label: t('memberships.days', { count: 60 }) },
            { value: '90', label: t('memberships.days', { count: 90 }) },
          ]}
        />
      </div>
      {due.isError ? (
        <ErrorState onRetry={() => void due.refetch()} />
      ) : due.isLoading ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : due.data?.items.length ? (
        <Card padding="none" className="overflow-hidden">
          <ul className="divide-y divide-border">
            {due.data.items.map((d) => (
              <li key={d.visitId} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
                <span className={`grid size-11 shrink-0 place-items-center rounded-[12px] ${d.overdue ? 'bg-danger/12 text-danger' : 'bg-primary/12 text-primary'}`}>
                  <ClipboardList aria-hidden className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-semibold">
                    {d.customerName}
                    <Badge size="sm" tone={d.plan === 'glacier' ? 'accent' : 'primary'}>
                      {t(`membership.${d.plan}`)}
                    </Badge>
                  </div>
                  <div className="text-caption text-subtle">{d.property ? `${d.property.line1}, ${d.property.city}` : '—'}</div>
                </div>
                <div className="flex items-center gap-3 sm:text-right">
                  <div>
                    <div className="font-semibold tabular-nums">{f.date(`${d.dueDate}T17:00:00Z`, 'medium')}</div>
                    {d.overdue ? <div className="text-caption font-semibold text-danger">{t('memberships.overdue')}</div> : <div className="text-caption text-subtle">{t('memberships.dueOn')}</div>}
                  </div>
                  <LinkButton to={jobLink(d)} size="sm" variant="secondary" iconLeft={<CalendarPlus aria-hidden />}>
                    {t('memberships.createJob')}
                  </LinkButton>
                </div>
              </li>
            ))}
          </ul>
          <div className="border-t border-border px-5 py-3 text-caption text-subtle">{p('memberships.dueCount', due.data.items.length)}</div>
        </Card>
      ) : (
        <Card>
          <EmptyState icon={Sparkles} title={t('memberships.noneDue')} description={t('memberships.noneDueBody')} />
        </Card>
      )}
    </div>
  );
}

function CustomerPicker({
  initialCustomerId,
  value,
  onChange,
  type,
}: {
  initialCustomerId: string | null;
  value: string | null;
  onChange: (id: string | null) => void;
  type?: 'residential' | 'commercial';
}) {
  const t = useAppT();
  const initial = useCustomer(initialCustomerId);
  const [selected, setSelected] = useState<Pick<CustomerListItemDto, 'id' | 'displayName'> | null>(null);
  useEffect(() => {
    if (initial.data && !selected) {
      setSelected({ id: initial.data.id, displayName: initial.data.displayName });
      onChange(initial.data.id);
    }
  }, [initial.data, selected, onChange]);
  return (
    <Combobox<Pick<CustomerListItemDto, 'id' | 'displayName'> & Partial<CustomerListItemDto>>
      label={t('common.customer')}
      placeholder={t('jobForm.customerPlaceholder')}
      value={value ? selected : null}
      onChange={(c) => {
        setSelected(c);
        onChange(c?.id ?? null);
      }}
      loadOptions={async (q) => (await searchCustomers(q)).filter((c) => !type || c.type === type)}
      getOptionKey={(c) => c.id}
      getOptionLabel={(c) => c.displayName}
      getOptionDescription={(c) => (c.primaryAddress ? `${c.primaryAddress.line1}, ${c.primaryAddress.city}` : undefined)}
      required
    />
  );
}

function DeepFreezeDialog({ initialCustomerId, onClose }: { initialCustomerId: string | null; onClose: () => void }) {
  const t = useAppT();
  const f = useFormatters();
  const toast = useToast();
  const navigate = useNavigate();
  const settings = useSettings();
  const { deepFreeze } = useMembershipActions();
  const [customerId, setCustomerId] = useState<string | null>(initialCustomerId);
  const customer = useCustomer(customerId);
  const methods = usePaymentMethods(customerId ?? '');
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const [methodId, setMethodId] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const properties = (customer.data?.properties ?? []).filter((p) => !p.archivedAt);
  const cards = useMemo(() => methods.data?.items ?? [], [methods.data]);
  useEffect(() => {
    if (properties.length && !properties.some((p) => p.id === propertyId)) setPropertyId(properties[0]!.id);
  }, [properties, propertyId]);
  useEffect(() => {
    if (cards.length && !cards.some((c) => c.id === methodId)) setMethodId((cards.find((c) => c.isDefault) ?? cards[0])!.id);
  }, [cards, methodId]);

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={t('memberships.newDeepFreeze')}
      description={t('memberships.deepFreezeBody', { price: f.money(settings.data?.settings.deepFreezeMonthlyCents ?? 4900) })}
      icon={
        <span className="grid size-12 place-items-center rounded-[14px] bg-[linear-gradient(135deg,#7dd3fc,#0ea5e9)] text-[#03121f]">
          <Snowflake aria-hidden className="size-6" />
        </span>
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={deepFreeze.isPending}
            disabled={!customerId || !propertyId || !methodId || !agreed}
            onClick={async () => {
              if (!customerId || !propertyId || !methodId) return;
              try {
                const m = await deepFreeze.mutateAsync({ customerId, propertyId, paymentMethodId: methodId, customerAgreed: true });
                toast.success(t('memberships.created'));
                navigate(`/memberships/${m.id}`);
              } catch (err) {
                setError(errorMessage(err, t('common.errorRetry')));
              }
            }}
          >
            {t('memberships.signUp')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <CustomerPicker initialCustomerId={initialCustomerId} value={customerId} onChange={setCustomerId} type="residential" />
        {customerId ? (
          <>
            {properties.length ? (
              <Select
                label={t('jobForm.property')}
                value={propertyId ?? ''}
                onChange={(e) => setPropertyId(e.target.value)}
                options={properties.map((p) => ({ value: p.id, label: `${p.label ? `${p.label} · ` : ''}${p.line1}, ${p.city}` }))}
              />
            ) : customer.isLoading ? null : (
              <p className="text-sm text-warning">{t('jobForm.noProperties')}</p>
            )}
            {methods.isLoading ? (
              <Skeleton className="h-20 w-full" />
            ) : cards.length ? (
              <RadioCards
                legend={t('memberships.payWith')}
                columns={1}
                value={methodId}
                onChange={setMethodId}
                options={cards.map((c) => ({
                  value: c.id,
                  title: c.type === 'card' ? `${c.brand ?? t('customers.card')} •••• ${c.last4 ?? ''}` : `${c.bankName ?? t('customers.bank')} •••• ${c.last4 ?? ''}`,
                  description: c.expMonth && c.expYear ? t('customers.expires', { date: `${String(c.expMonth).padStart(2, '0')}/${String(c.expYear).slice(-2)}` }) : undefined,
                }))}
              />
            ) : (
              <div className="rounded-md border border-warning/30 bg-warning/8 px-4 py-3 text-sm text-warning">{t('memberships.noCard')}</div>
            )}
            <Checkbox label={t('memberships.agreed')} description={t('memberships.agreedHint')} checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          </>
        ) : null}
        {error ? (
          <p role="alert" className="rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

function GlacierDialog({ initialCustomerId, onClose }: { initialCustomerId: string | null; onClose: () => void }) {
  const t = useAppT();
  const toast = useToast();
  const navigate = useNavigate();
  const settings = useSettings();
  const { glacier } = useMembershipActions();
  const [customerId, setCustomerId] = useState<string | null>(initialCustomerId);
  const customer = useCustomer(customerId);
  const [propertyId, setPropertyId] = useState('');
  const [price, setPrice] = useState('');
  const [billing, setBilling] = useState<GlacierBillingInterval>('quarter');
  const [visits, setVisits] = useState<string>('');
  const [startDate, setStartDate] = useState('');
  const [firstVisitDue, setFirstVisitDue] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const cents = parseCentsInput(price);
  const properties = (customer.data?.properties ?? []).filter((p) => !p.archivedAt);
  const defaultVisits = settings.data?.settings.glacierVisitsPerYear ?? 4;

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={t('memberships.newGlacier')}
      description={t('memberships.glacierBody')}
      icon={
        <span className="grid size-12 place-items-center rounded-[14px] bg-[linear-gradient(135deg,#fde68a,#f59e0b)] text-[#1c0900]">
          <Building2 aria-hidden className="size-6" />
        </span>
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={glacier.isPending}
            disabled={!customerId || cents == null}
            onClick={async () => {
              if (!customerId || cents == null) return;
              try {
                const m = await glacier.mutateAsync({
                  customerId,
                  propertyId: propertyId || null,
                  priceCents: cents,
                  billingInterval: billing,
                  ...(visits ? { visitsPerYear: Number(visits) } : {}),
                  ...(notes.trim() ? { agreementNotes: notes.trim() } : {}),
                  ...(startDate ? { startDate } : {}),
                  ...(firstVisitDue ? { firstVisitDue } : {}),
                });
                toast.success(t('memberships.created'));
                navigate(`/memberships/${m.id}`);
              } catch (err) {
                setError(errorMessage(err, t('common.errorRetry')));
              }
            }}
          >
            {t('memberships.createAgreement')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <CustomerPicker initialCustomerId={initialCustomerId} value={customerId} onChange={setCustomerId} />
        {customerId && properties.length ? (
          <Select
            label={t('memberships.building')}
            value={propertyId}
            onChange={(e) => setPropertyId(e.target.value)}
            options={[{ value: '', label: t('memberships.allBuildings') }, ...properties.map((p) => ({ value: p.id, label: `${p.label ? `${p.label} · ` : ''}${p.line1}` }))]}
          />
        ) : null}
        <div className="grid gap-4 sm:grid-cols-3">
          <Input label={t('memberships.price')} inputMode="decimal" leading="$" value={price} onChange={(e) => setPrice(e.target.value)} error={price && cents == null ? t('invoices.amountInvalid') : undefined} required />
          <Select
            label={t('memberships.interval')}
            value={billing}
            onChange={(e) => setBilling(e.target.value as GlacierBillingInterval)}
            options={GLACIER_BILLING_INTERVALS.map((i) => ({ value: i, label: t(`interval.${i}`) }))}
          />
          <Select
            label={t('memberships.visitsPerYear')}
            value={visits}
            onChange={(e) => setVisits(e.target.value)}
            options={[{ value: '', label: t('memberships.defaultVisits', { count: defaultVisits }) }, ...VISITS_PER_YEAR_OPTIONS.map((v) => ({ value: String(v), label: String(v) }))]}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <DateInput label={t('memberships.startDate')} value={startDate} onChange={setStartDate} hint={t('memberships.startDateHint')} />
          <DateInput label={t('memberships.firstVisit')} value={firstVisitDue} onChange={setFirstVisitDue} hint={t('memberships.firstVisitHint')} />
        </div>
        <Textarea label={t('memberships.agreementNotes')} hint={t('memberships.agreementNotesHint')} value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} autoGrow optional />
        {error ? (
          <p role="alert" className="rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

