import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  Archive,
  ArchiveRestore,
  Building2,
  CalendarPlus,
  CreditCard,
  FilePlus2,
  Home,
  KeyRound,
  Mail,
  MapPin,
  MessageSquareOff,
  MessageSquareText,
  Navigation,
  Pencil,
  Phone,
  Plus,
  QrCode,
  Smartphone,
  Snowflake,
  Star,
  Trash2,
  UserRound,
  Users,
} from 'lucide-react';
import {
  AddressLink,
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  EquipmentCard,
  ErrorState,
  IconButton,
  MembershipCard,
  MoneyText,
  PageHeader,
  Skeleton,
  StatusPill,
  Switch,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  mapsUrl,
  useFormatters,
  useToast,
} from '@ias/ui';
import type { CustomerDetailDto, PropertyDto, Refrigerant } from '@ias/shared';
import { useCustomer, useCustomerMutations, usePaymentMethods } from '../../api/customers';
import { useCreateEstimate } from '../../api/invoices';
import { useWho } from '../../auth/AuthProvider';
import { hasPermission } from '../../auth/logic';
import { BackLink } from '../../components/BackLink';
import { equipmentGlyphUrl } from '../../components/EquipmentGlyph';
import { LinkButton } from '../../components/LinkButton';
import { errorMessage, isNotFound } from '../../lib/errors';
import { usePageTitle } from '../../lib/title';
import { stickersHref } from '../../lib/stickers';
import { useBack } from '../../lib/useBack';
import { NotFoundPage } from '../../shell/guards';
import { useAppT } from '../../i18n';
import { ContactDialog, EditCustomerDialog, EquipmentDialog, PropertyDialog } from './customerDialogs';
import { CustomerHistory, CustomerInvoices, CustomerMessages } from './customerTabs';

export function CustomerDetailPage() {
  const { id = '' } = useParams();
  const t = useAppT();
  const customer = useCustomer(id);
  const back = useBack('/customers', t('nav.customers'));
  usePageTitle(customer.data?.displayName ?? t('nav.customers'));
  if (customer.isError && isNotFound(customer.error)) return <NotFoundPage />;
  if (customer.isError && !customer.data)
    return (
      <>
        <PageHeader back={back} title={t('nav.customers')} />
        <ErrorState onRetry={() => void customer.refetch()} />
      </>
    );
  if (!customer.data)
    return (
      <>
        <PageHeader back={back} title={<Skeleton className="h-9 w-72" />} />
        <Skeleton className="mb-6 h-44 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </>
    );
  return <CustomerView customer={customer.data} back={back} />;
}

type Dialogs =
  | { kind: 'edit' }
  | { kind: 'property'; property: PropertyDto | null }
  | { kind: 'equipment'; propertyId: string; equipmentId: string | null }
  | { kind: 'contact'; contactId: string | null }
  | { kind: 'archive' }
  | { kind: 'archiveProperty'; property: PropertyDto }
  | null;

function CustomerView({ customer: c, back }: { customer: CustomerDetailDto; back: ReturnType<typeof useBack> }) {
  const t = useAppT();
  const f = useFormatters();
  const who = useWho();
  const toast = useToast();
  const navigate = useNavigate();
  const canWrite = hasPermission(who, 'customers.write');
  const [tab, setTab] = useState('overview');
  const [dialog, setDialog] = useState<Dialogs>(null);
  const mutations = useCustomerMutations(c.id);
  const createEstimate = useCreateEstimate();
  const activeProperties = c.properties.filter((p) => !p.archivedAt);
  const archivedProperties = c.properties.filter((p) => p.archivedAt);
  const primary = activeProperties.find((p) => p.isBilling) ?? activeProperties[0];

  return (
    <>
      <BackLink {...back} />
      <Card variant="glass" padding="lg" className="mb-6 overflow-hidden">
        <div aria-hidden className="pointer-events-none absolute -top-24 -right-24 size-72 rounded-full bg-accent/14 blur-3xl" />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center">
          <Avatar name={c.displayName} size="xl" color={c.type === 'commercial' ? 'gold' : 'ice'} />
          <div className="min-w-0 flex-1">
            <div className="eyebrow mb-1.5 text-accent">{t('customers.customerSince', { year: new Date(c.createdAt).getFullYear() })}</div>
            <h1 className="font-display text-title leading-tight font-normal">{c.displayName}</h1>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge tone="primary" dot icon={c.type === 'commercial' ? Building2 : Home}>
                {t(c.type === 'commercial' ? 'common.commercial' : 'common.residential')}
              </Badge>
              <Badge>{c.language === 'es' ? t('common.speaksSpanish') : t('common.speaksEnglish')}</Badge>
              {c.smsConsent ? (
                <Badge tone="success" icon={MessageSquareText}>
                  {t('customers.textsOk')}
                </Badge>
              ) : (
                <Badge icon={MessageSquareOff}>{t('customers.noTexts')}</Badge>
              )}
              {c.membership ? (
                <Badge tone="accent" icon={Snowflake}>
                  {t(`membership.${c.membership.plan}`)}
                </Badge>
              ) : null}
              {c.status === 'archived' ? <Badge tone="neutral">{t('customers.archived')}</Badge> : null}
              {c.externalRef ? <Badge tone="neutral">HCP {c.externalRef}</Badge> : null}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-5 text-sm">
              {c.phone ? (
                <a href={`tel:${c.phone}`} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-primary hover:underline">
                  <Phone aria-hidden className="size-4" />
                  {f.phone(c.phone)}
                </a>
              ) : null}
              {c.email ? (
                <a href={`mailto:${c.email}`} className="inline-flex min-h-11 min-w-0 items-center gap-1.5 font-semibold text-primary hover:underline">
                  <Mail aria-hidden className="size-4" />
                  <span className="truncate">{c.email}</span>
                </a>
              ) : null}
              {primary ? <AddressLink address={primary} className="min-h-11" /> : null}
            </div>
          </div>
          <div className="flex flex-col gap-3 lg:items-end">
            <div className="grid grid-cols-4 gap-2 lg:w-[19rem]">
              <QuickAction href={c.phone ? `tel:${c.phone}` : undefined} icon={<Phone aria-hidden />} label={t('job.call')} />
              <QuickAction href={c.phone ? `sms:${c.phone}` : undefined} icon={<MessageSquareText aria-hidden />} label={t('job.text')} />
              <QuickAction href={c.email ? `mailto:${c.email}` : undefined} icon={<Mail aria-hidden />} label={t('common.email')} />
              <QuickAction href={primary ? mapsUrl(primary, 'auto', true) : undefined} icon={<Navigation aria-hidden />} label={t('customers.maps')} external />
            </div>
            <div className="flex flex-wrap gap-2 lg:justify-end">
              {canWrite ? (
                <Button variant="ghost" size="sm" iconLeft={<Pencil aria-hidden />} onClick={() => setDialog({ kind: 'edit' })}>
                  {t('common.edit')}
                </Button>
              ) : null}
              {hasPermission(who, 'estimates.write') && primary ? (
                <Button
                  variant="outline"
                  size="sm"
                  iconLeft={<FilePlus2 aria-hidden />}
                  loading={createEstimate.isPending}
                  onClick={async () => {
                    try {
                      const created = await createEstimate.mutateAsync({ customerId: c.id, propertyId: primary.id, title: t('customers.estimateDefaultTitle') });
                      navigate(`/estimates/${created.id}`);
                    } catch (err) {
                      toast.error(errorMessage(err, t('common.errorRetry')));
                    }
                  }}
                >
                  {t('customers.estimate')}
                </Button>
              ) : null}
              {hasPermission(who, 'jobs.schedule') ? (
                <LinkButton to={`/jobs/new?customer=${c.id}`} size="sm" iconLeft={<CalendarPlus aria-hidden />}>
                  {t('customers.bookVisit')}
                </LinkButton>
              ) : null}
            </div>
          </div>
        </div>
      </Card>

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Metric label={t('customers.openJobs')} value={c.counts.openJobs} hint={t('customers.ofTotal', { total: c.counts.jobs })} />
        <Metric label={t('customers.openEstimates')} value={c.counts.openEstimates} hint={t('customers.ofTotal', { total: c.counts.estimates })} />
        <Metric label={t('customers.unpaidInvoices')} value={c.counts.unpaidInvoices} hint={t('customers.ofTotal', { total: c.counts.invoices })} />
        <Metric
          label={t('customers.openBalance')}
          value={<MoneyText cents={c.openBalanceCents} tone={c.openBalanceCents > 0 ? 'accent' : 'muted'} size="lg" strong />}
        />
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabList aria-label={t('customers.sections')} className="mb-5">
          <Tab value="overview">{t('job.overview')}</Tab>
          <Tab value="properties" count={c.counts.equipment}>
            {t('customers.propertiesTab')}
          </Tab>
          <Tab value="people" count={c.contacts.length + c.portalUsers.length}>
            {t('customers.peopleTab')}
          </Tab>
          <Tab value="history">{t('customers.historyTab')}</Tab>
          <Tab value="billing">{t('customers.billingTab')}</Tab>
          <Tab value="messages">{t('customers.messagesTab')}</Tab>
        </TabList>

        <TabPanel value="overview">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6 2xl:grid-cols-[420px_minmax(0,1fr)]">
            <section aria-label={t('nav.memberships')} className="grid grid-cols-[minmax(0,1fr)] content-start gap-5 md:grid-cols-2 2xl:grid-cols-1">
              {c.memberships.length ? (
                c.memberships.map((m) => (
                  <MembershipCard
                    key={m.id}
                    plan={m.plan}
                    status={m.status}
                    memberName={c.displayName}
                    propertyName={c.properties.find((p) => p.id === m.propertyId)?.line1}
                    memberSince={m.startedAt ?? undefined}
                    nextVisit={m.nextMaintenanceDue ? `${m.nextMaintenanceDue}T17:00:00Z` : undefined}
                    footer={
                      <div className="flex justify-end">
                        <LinkButton to={`/memberships/${m.id}`} size="sm" variant="secondary">
                          {t('common.open')}
                        </LinkButton>
                      </div>
                    }
                  />
                ))
              ) : (
                <Card>
                  <EmptyState
                    size="sm"
                    icon={Snowflake}
                    title={t('customers.noMembership')}
                    description={c.type === 'commercial' ? t('customers.noMembershipGlacier') : t('customers.noMembershipDeepFreeze')}
                    action={
                      hasPermission(who, 'memberships.manage') ? (
                        <LinkButton to={`/memberships?new=${c.type === 'commercial' ? 'glacier' : 'deep_freeze'}&customer=${c.id}`} size="sm">
                          {t('customers.addMembership')}
                        </LinkButton>
                      ) : undefined
                    }
                  />
                </Card>
              )}
            </section>
            <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-6">
              {c.internalNotes ? (
                <Card padding="lg" className="border-warning/25">
                  <CardHeader title={t('job.internalNotes')} />
                  <p className="text-sm whitespace-pre-line">{c.internalNotes}</p>
                </Card>
              ) : null}
              <CustomerHistory customerId={c.id} compact />
            </div>
          </div>
        </TabPanel>

        <TabPanel value="properties">
          <div className="grid gap-6">
            {activeProperties.map((p) => (
              <PropertySection
                key={p.id}
                property={p}
                customer={c}
                canWrite={canWrite}
                onEdit={() => setDialog({ kind: 'property', property: p })}
                onArchive={() => setDialog({ kind: 'archiveProperty', property: p })}
                onAddEquipment={() => setDialog({ kind: 'equipment', propertyId: p.id, equipmentId: null })}
                onEditEquipment={(id) => setDialog({ kind: 'equipment', propertyId: p.id, equipmentId: id })}
              />
            ))}
            {!activeProperties.length ? (
              <Card>
                <EmptyState size="sm" icon={MapPin} title={t('customers.noAddresses')} />
              </Card>
            ) : null}
            {canWrite ? (
              <Button variant="secondary" iconLeft={<Plus aria-hidden />} className="justify-self-start" onClick={() => setDialog({ kind: 'property', property: null })}>
                {t('customers.addAddress')}
              </Button>
            ) : null}
            {archivedProperties.length ? (
              <section aria-labelledby="archived-addresses">
                <h3 id="archived-addresses" className="eyebrow mb-2 text-subtle">
                  {t('customers.archivedAddresses')}
                </h3>
                <Card padding="none">
                  <ul className="divide-y divide-border">
                    {archivedProperties.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                        <MapPin aria-hidden className="size-4 shrink-0 text-subtle" />
                        <span className="min-w-0 flex-1 text-sm text-muted">
                          <span className="font-semibold text-fg">{p.label ?? p.line1}</span>
                          {p.label ? ` · ${p.line1}` : ''}, {p.city}
                        </span>
                        {canWrite ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            iconLeft={<ArchiveRestore aria-hidden />}
                            aria-label={`${t('customers.restoreAddress')}: ${p.label ?? p.line1}`}
                            loading={mutations.restoreProperty.isPending && mutations.restoreProperty.variables === p.id}
                            onClick={async () => {
                              try {
                                await mutations.restoreProperty.mutateAsync(p.id);
                                toast.success(t('customers.addressRestored'));
                              } catch (err) {
                                toast.error(errorMessage(err, t('common.errorRetry')));
                              }
                            }}
                          >
                            {t('customers.restoreAddress')}
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </Card>
              </section>
            ) : null}
          </div>
        </TabPanel>

        <TabPanel value="people">
          <PeopleTab customer={c} canWrite={canWrite} onContact={(id) => setDialog({ kind: 'contact', contactId: id })} />
        </TabPanel>

        <TabPanel value="history">
          <CustomerHistory customerId={c.id} />
        </TabPanel>

        <TabPanel value="billing">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
            <CustomerInvoices customerId={c.id} />
            <PaymentMethods customerId={c.id} canWrite={canWrite} />
          </div>
        </TabPanel>

        <TabPanel value="messages">
          <CustomerMessages customerId={c.id} />
        </TabPanel>
      </Tabs>

      {canWrite ? (
        <div className="mt-10 flex justify-end border-t border-border pt-6">
          {c.status === 'active' ? (
            <Button variant="ghost" size="sm" iconLeft={<Archive aria-hidden />} onClick={() => setDialog({ kind: 'archive' })}>
              {t('customers.archive')}
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              iconLeft={<ArchiveRestore aria-hidden />}
              loading={mutations.restore.isPending}
              onClick={() => mutations.restore.mutate()}
            >
              {t('customers.restore')}
            </Button>
          )}
        </div>
      ) : null}

      {dialog?.kind === 'edit' ? <EditCustomerDialog customer={c} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'property' ? <PropertyDialog customerId={c.id} customerType={c.type} property={dialog.property} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'equipment' ? (
        <EquipmentDialog
          customerId={c.id}
          propertyId={dialog.propertyId}
          equipment={c.properties.flatMap((p) => p.equipment).find((e) => e.id === dialog.equipmentId) ?? null}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'contact' ? (
        <ContactDialog customerId={c.id} contact={c.contacts.find((x) => x.id === dialog.contactId) ?? null} onClose={() => setDialog(null)} />
      ) : null}
      <ConfirmDialog
        open={dialog?.kind === 'archive'}
        onClose={() => setDialog(null)}
        title={t('customers.archiveTitle', { name: c.displayName })}
        description={t('customers.archiveBody')}
        confirmLabel={t('customers.archive')}
        onConfirm={async () => {
          await mutations.archive.mutateAsync();
          toast.success(t('customers.archivedToast'));
        }}
      />
      <ConfirmDialog
        open={dialog?.kind === 'archiveProperty'}
        onClose={() => setDialog(null)}
        title={t('customers.archiveAddressTitle', { address: dialog?.kind === 'archiveProperty' ? (dialog.property.label ?? dialog.property.line1) : '' })}
        description={t('customers.archiveAddressBody')}
        confirmLabel={t('customers.archiveAddress')}
        danger
        onConfirm={async () => {
          if (dialog?.kind !== 'archiveProperty') return;
          try {
            const { result } = await mutations.removeProperty.mutateAsync(dialog.property.id);
            toast.success(result === 'deleted' ? t('customers.addressDeleted') : t('customers.addressArchived'));
            setDialog(null);
          } catch (err) {
            toast.error(errorMessage(err, t('common.errorRetry')));
          }
        }}
      />
    </>
  );
}

function QuickAction({ href, icon, label, external }: { href: string | undefined; icon: React.ReactNode; label: string; external?: boolean }) {
  const cls =
    'flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-lg border border-border bg-surface-2/50 text-caption font-semibold transition-colors [&_svg]:size-5';
  if (!href)
    return (
      <span aria-disabled className={`${cls} cursor-not-allowed text-subtle opacity-50`}>
        {icon}
        {label}
      </span>
    );
  return (
    <a href={href} className={`${cls} text-fg hover:bg-fg/6`} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}>
      {icon}
      {label}
    </a>
  );
}

function Metric({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <Card padding="md">
      <div className="text-caption text-subtle">{label}</div>
      <div className="mt-1 font-display text-2xl tabular-nums">{value}</div>
      {hint ? <div className="text-caption text-subtle">{hint}</div> : null}
    </Card>
  );
}

function PropertySection({
  property: p,
  customer,
  canWrite,
  onEdit,
  onArchive,
  onAddEquipment,
  onEditEquipment,
}: {
  property: PropertyDto;
  customer: CustomerDetailDto;
  canWrite: boolean;
  onEdit: () => void;
  onArchive: () => void;
  onAddEquipment: () => void;
  onEditEquipment: (id: string) => void;
}) {
  const t = useAppT();
  return (
    <section aria-label={p.label ?? p.line1}>
      <Card padding="lg">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-[12px] bg-primary/12 text-primary">
              {customer.type === 'commercial' ? <Building2 aria-hidden className="size-5" /> : <Home aria-hidden className="size-5" />}
            </span>
            <div className="min-w-0">
              <h3 className="flex flex-wrap items-center gap-2 font-display text-heading">
                {p.label ?? p.line1}
                {p.isBilling ? <Badge size="sm">{t('customers.billing')}</Badge> : null}
              </h3>
              <AddressLink address={p} multiline directions />
              <div className="mt-1 text-caption text-subtle">{t(`county.${p.county}`)}</div>
            </div>
          </div>
          {canWrite ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" iconLeft={<Pencil aria-hidden />} onClick={onEdit}>
                {t('common.edit')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                iconLeft={<Archive aria-hidden />}
                onClick={onArchive}
                aria-label={`${t('customers.archiveAddress')}: ${p.label ?? p.line1}`}
              >
                {t('customers.archiveAddress')}
              </Button>
              {p.equipment.some((e) => e.status === 'active') ? (
                <LinkButton
                  size="sm"
                  variant="ghost"
                  iconLeft={<QrCode aria-hidden />}
                  to={stickersHref({ propertyId: p.id }, `/customers/${customer.id}`)}
                  aria-label={`${t('qr.printAll')}: ${p.label ?? p.line1}`}
                >
                  {t('qr.printAll')}
                </LinkButton>
              ) : null}
              <Button size="sm" variant="secondary" iconLeft={<Plus aria-hidden />} onClick={onAddEquipment}>
                {t('customers.addEquipment')}
              </Button>
            </div>
          ) : null}
        </div>
        {p.accessNotes ? (
          <div className="mt-4 flex items-start gap-2 rounded-md border border-warning/25 bg-warning/8 px-3 py-2.5 text-sm text-warning">
            <KeyRound aria-hidden className="mt-0.5 size-4 shrink-0" />
            <p className="whitespace-pre-line">{p.accessNotes}</p>
          </div>
        ) : null}
        {p.equipment.length ? (
          <div className="mt-5 grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {p.equipment.map((e) => (
              <EquipmentCard
                key={e.id}
                type={e.type}
                name={e.name ?? undefined}
                brand={e.brand}
                model={e.model}
                serial={e.serial}
                tonnage={e.tonnage}
                refrigerant={e.refrigerant as Refrigerant | null}
                filterSize={e.filterSize}
                installedOn={e.installDate}
                location={e.location}
                status={e.status}
                photoUrl={equipmentGlyphUrl(e.type, e.status === 'retired' ? 'slate' : 'ice')}
                actions={
                  canWrite ? (
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="ghost" iconLeft={<Pencil aria-hidden />} onClick={() => onEditEquipment(e.id)}>
                        {t('common.edit')}
                      </Button>
                      {e.status === 'active' ? (
                        <LinkButton
                          size="sm"
                          variant="ghost"
                          iconLeft={<QrCode aria-hidden />}
                          to={stickersHref({ equipmentId: e.id }, `/customers/${customer.id}`)}
                          aria-label={t('qr.stickerAria', { name: e.name || t(`equipment.type.${e.type}`) })}
                        >
                          {t('qr.sticker')}
                        </LinkButton>
                      ) : null}
                    </div>
                  ) : undefined
                }
              />
            ))}
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted">{t('customers.noEquipment')}</p>
        )}
      </Card>
    </section>
  );
}

function PeopleTab({ customer: c, canWrite, onContact }: { customer: CustomerDetailDto; canWrite: boolean; onContact: (id: string | null) => void }) {
  const t = useAppT();
  const f = useFormatters();
  const toast = useToast();
  const { removeContact, updatePortalUser } = useCustomerMutations(c.id);
  const [removing, setRemoving] = useState<string | null>(null);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-2">
      <Card padding="none">
        <div className="p-5 pb-3">
          <CardHeader
            className="mb-0"
            title={t('customers.contacts')}
            description={t('customers.contactsHint')}
            action={
              canWrite ? (
                <Button size="sm" variant="secondary" iconLeft={<Plus aria-hidden />} onClick={() => onContact(null)}>
                  {t('customers.addContact')}
                </Button>
              ) : null
            }
          />
        </div>
        {c.contacts.length ? (
          <ul className="divide-y divide-border">
            {c.contacts.map((p) => (
              <li key={p.id} className="flex items-start gap-3 px-5 py-4">
                <Avatar name={p.name} size="md" decorative />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                    {p.name}
                    {p.isPrimary ? <Star aria-label={t('customers.primaryContact')} className="size-4 fill-current text-accent" /> : null}
                    {p.role ? <span className="text-caption font-normal text-subtle">· {p.role}</span> : null}
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 text-sm">
                    {p.phone ? (
                      <a className="text-primary hover:underline" href={`tel:${p.phone}`}>
                        {f.phone(p.phone)}
                      </a>
                    ) : null}
                    {p.email ? (
                      <a className="truncate text-primary hover:underline" href={`mailto:${p.email}`}>
                        {p.email}
                      </a>
                    ) : null}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {p.canApprove ? <Badge size="sm" tone="success">{t('customers.canApproveShort')}</Badge> : null}
                    {p.smsConsent ? <Badge size="sm" icon={MessageSquareText}>{t('customers.textsOk')}</Badge> : null}
                  </div>
                </div>
                {canWrite ? (
                  <div className="flex shrink-0 gap-1">
                    <IconButton label={t('common.edit')} icon={Pencil} variant="ghost" size="sm" onClick={() => onContact(p.id)} />
                    <IconButton label={t('common.remove')} icon={Trash2} variant="ghost" size="sm" onClick={() => setRemoving(p.id)} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <div className="px-5 pb-5">
            <EmptyState size="sm" icon={Users} title={t('customers.noContacts')} />
          </div>
        )}
      </Card>

      <Card padding="none">
        <div className="p-5 pb-3">
          <CardHeader className="mb-0" title={t('customers.appAccess')} description={t('customers.appAccessHint')} />
        </div>
        {c.portalUsers.length ? (
          <ul className="divide-y divide-border">
            {c.portalUsers.map((u) => (
              <li key={u.id} className="grid gap-3 px-5 py-4">
                <div className="flex items-start gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/12 text-primary">
                    <Smartphone aria-hidden className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-semibold">
                      {u.name}
                      <StatusPill kind="portalUser" status={u.status} size="sm" />
                    </div>
                    <div className="text-caption text-subtle">
                      {[u.phone ? f.phone(u.phone) : null, u.email].filter(Boolean).join(' · ')}
                    </div>
                    <div className="text-caption text-subtle">
                      {u.lastLoginAt ? t('customers.lastSeen', { time: f.relative(u.lastLoginAt) }) : t('customers.neverSignedIn')}
                    </div>
                  </div>
                </div>
                {canWrite && (u.status === 'active' || u.status === 'disabled') ? (
                  <div className="grid gap-2 pl-13 sm:grid-cols-2">
                    <Switch
                      size="sm"
                      label={t('customers.canApproveShort')}
                      checked={u.canApprove}
                      onCheckedChange={(v) =>
                        updatePortalUser.mutate(
                          { id: u.id, input: { canApprove: v } },
                          { onError: (err) => toast.error(errorMessage(err, t('common.errorRetry'))) },
                        )
                      }
                    />
                    <Switch
                      size="sm"
                      label={t('customers.accessEnabled')}
                      checked={u.status === 'active'}
                      onCheckedChange={(v) =>
                        updatePortalUser.mutate(
                          { id: u.id, input: { status: v ? 'active' : 'disabled' } },
                          {
                            onSuccess: () => toast.success(v ? t('customers.accessOn') : t('customers.accessOff')),
                            onError: (err) => toast.error(errorMessage(err, t('common.errorRetry'))),
                          },
                        )
                      }
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <div className="px-5 pb-5">
            <EmptyState size="sm" icon={UserRound} title={t('customers.noAppUsers')} description={t('customers.noAppUsersBody')} />
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        danger
        title={t('customers.removeContactTitle')}
        confirmLabel={t('common.remove')}
        onConfirm={async () => {
          if (removing) await removeContact.mutateAsync(removing);
          toast.success(t('common.saved'));
        }}
      />
    </div>
  );
}

function PaymentMethods({ customerId, canWrite }: { customerId: string; canWrite: boolean }) {
  const t = useAppT();
  const toast = useToast();
  const methods = usePaymentMethods(customerId);
  const { turnOffAutopay } = useCustomerMutations(customerId);
  return (
    <Card padding="none">
      <div className="p-5 pb-3">
        <CardHeader className="mb-0" title={t('customers.savedMethods')} description={t('customers.savedMethodsHint')} />
      </div>
      {methods.isLoading ? (
        <div className="px-5 pb-5">
          <Skeleton className="h-16 w-full" />
        </div>
      ) : methods.data?.items.length ? (
        <ul className="divide-y divide-border">
          {methods.data.items.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-5 py-4">
              <span className="grid h-9 w-12 place-items-center rounded-md border border-border bg-surface-2 text-subtle">
                <CreditCard aria-hidden className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="font-semibold capitalize">
                  {m.type === 'card' ? `${m.brand ?? t('customers.card')} •••• ${m.last4 ?? ''}` : `${m.bankName ?? t('customers.bank')} •••• ${m.last4 ?? ''}`}
                </div>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {m.expMonth && m.expYear ? (
                    <span className="text-caption text-subtle tabular-nums">
                      {t('customers.expires', { date: `${String(m.expMonth).padStart(2, '0')}/${String(m.expYear).slice(-2)}` })}
                    </span>
                  ) : null}
                  {m.isDefault ? <Badge size="sm">{t('customers.default')}</Badge> : null}
                  {m.autopayEnabled ? <Badge size="sm" tone="success">{t('customers.autopayOn')}</Badge> : null}
                  {m.usedByMembership ? <Badge size="sm" tone="primary" icon={Snowflake}>{t('nav.memberships')}</Badge> : null}
                </div>
              </div>
              {canWrite && m.autopayEnabled ? (
                <Button
                  size="sm"
                  variant="ghost"
                  loading={turnOffAutopay.isPending}
                  onClick={() =>
                    turnOffAutopay.mutate(m.id, {
                      onSuccess: () => toast.success(t('customers.autopayOff')),
                      onError: (err) => toast.error(errorMessage(err, t('common.errorRetry'))),
                    })
                  }
                >
                  {t('customers.turnOffAutopay')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 pb-5 text-sm text-muted">{t('customers.noSavedMethods')}</p>
      )}
    </Card>
  );
}
