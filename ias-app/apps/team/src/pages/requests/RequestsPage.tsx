import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { CalendarPlus, Clock, Inbox, MessageSquareText, Smartphone, ThumbsDown, Wrench, Zap } from 'lucide-react';
import {
  AddressLink,
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  LoadMore,
  PageHeader,
  PhoneLink,
  Sheet,
  Skeleton,
  StatusPill,
  Tab,
  TabList,
  Tabs,
  Textarea,
  cn,
  useFormatters,
  useI18n,
  useIsDesktop,
  useToast,
} from '@ias/ui';
import { SERVICE_REQUEST_STATUSES, preferredTimesText, type ServiceRequestDto, type ServiceRequestStatus } from '@ias/shared';
import { useDeclineRequest, useRequest, useRequests } from '../../api/customers';
import { LinkButton } from '../../components/LinkButton';
import { errorMessage } from '../../lib/errors';
import { usePageTitle } from '../../lib/title';
import { useAppT } from '../../i18n';

export function RequestsPage() {
  const t = useAppT();
  const f = useFormatters();
  const navigate = useNavigate();
  const desktop = useIsDesktop();
  usePageTitle(t('requests.title'));
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const status = (SERVICE_REQUEST_STATUSES as readonly string[]).includes(params.get('status') ?? '')
    ? (params.get('status') as ServiceRequestStatus)
    : 'new';
  const list = useRequests(status);
  const selectedId = id ?? (desktop ? list.items[0]?.id : undefined);
  const open = (requestId: string) => navigate(`/requests/${requestId}${status !== 'new' ? `?status=${status}` : ''}`);

  return (
    <>
      <PageHeader title={t('requests.title')} subtitle={t('requests.subtitle')}>
        <Tabs
          value={status}
          onValueChange={(v) => {
            setParams(v === 'new' ? {} : { status: v });
            if (id) navigate(`/requests${v === 'new' ? '' : `?status=${v}`}`, { replace: true });
          }}
          variant="pill"
        >
          <TabList aria-label={t('common.status')}>
            {SERVICE_REQUEST_STATUSES.map((s) => (
              <Tab key={s} value={s}>
                {t(`requests.tab.${s}`)}
              </Tab>
            ))}
          </TabList>
        </Tabs>
      </PageHeader>

      {list.isError && !list.data ? (
        <ErrorState onRetry={() => void list.refetch()} />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
          <div className="min-w-0">
            {list.isLoading ? (
              <Card padding="none" className="divide-y divide-border">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="space-y-2 p-4">
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-3 w-1/2" />
                  </div>
                ))}
              </Card>
            ) : list.items.length ? (
              <Card padding="none" className="overflow-hidden">
                <ul className="divide-y divide-border">
                  {list.items.map((r) => (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => open(r.id)}
                        aria-current={r.id === selectedId ? 'true' : undefined}
                        className={cn(
                          'flex w-full gap-3 px-4 py-3.5 text-left transition-colors hover:bg-fg/4',
                          r.id === selectedId && 'bg-primary/8 shadow-[inset_3px_0_0_var(--ias-primary)]',
                        )}
                      >
                        <span
                          className={cn(
                            'grid size-10 shrink-0 place-items-center rounded-[12px]',
                            r.kind === 'emergency' ? 'bg-danger/14 text-danger' : 'bg-accent/14 text-accent',
                          )}
                        >
                          {r.kind === 'emergency' ? <Zap aria-hidden className="size-5" /> : <Inbox aria-hidden className="size-5" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate font-semibold">{r.customer.displayName}</span>
                            <span className="shrink-0 text-caption text-subtle">{f.relative(r.createdAt)}</span>
                          </span>
                          <span className="mt-0.5 line-clamp-2 text-sm text-muted">{r.description}</span>
                          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <Badge size="sm">{t(`request.kind.${r.kind}`)}</Badge>
                            {r.property ? <span className="text-caption text-subtle">{r.property.city}</span> : null}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : (
              <Card>
                <EmptyState icon={Inbox} title={t('requests.empty')} description={status === 'new' ? t('requests.emptyNew') : undefined} />
              </Card>
            )}
            {list.items.length > 0 ? (
              <LoadMore className="mt-4" hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onLoadMore={() => void list.fetchNextPage()} />
            ) : null}
          </div>
          {desktop ? (
            <div className="min-w-0">
              {selectedId ? (
                <RequestDetail id={selectedId} />
              ) : (
                <Card className="grid min-h-72 place-items-center">
                  <p className="text-muted">{t('requests.select')}</p>
                </Card>
              )}
            </div>
          ) : null}
        </div>
      )}
      {!desktop ? (
        <Sheet open={Boolean(id)} onClose={() => navigate(`/requests${status !== 'new' ? `?status=${status}` : ''}`)} title={t('requests.title')}>
          {id ? <RequestDetail id={id} bare /> : null}
        </Sheet>
      ) : null}
    </>
  );
}

function RequestDetail({ id, bare = false }: { id: string; bare?: boolean }) {
  const t = useAppT();
  const f = useFormatters();
  const { language } = useI18n();
  const request = useRequest(id);
  const [declineOpen, setDeclineOpen] = useState(false);
  if (request.isError) return <ErrorState onRetry={() => void request.refetch()} />;
  if (!request.data) return <Skeleton className="h-96 w-full rounded-xl" />;
  const r = request.data;
  // The customer picked stable keys (and maybe wrote a note); the office reads them in its own language.
  const preferred = preferredTimesText({ slots: r.preferredTimeSlots, note: r.preferredTimesNote }, language);
  const content = (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="eyebrow mb-1 text-accent">{t(`request.kind.${r.kind}`)}</div>
          <h2 className="font-display text-title leading-tight">{r.customer.displayName}</h2>
          <p className="mt-1 flex items-center gap-1.5 text-caption text-subtle">
            <Clock aria-hidden className="size-3.5" />
            {t('requests.received', { time: f.dateTime(r.createdAt) })}
          </p>
        </div>
        <StatusPill kind="serviceRequest" status={r.status} />
      </div>

      <div className="rounded-lg border border-border bg-surface-2/50 p-4">
        <h3 className="eyebrow mb-2 flex items-center gap-1.5 text-subtle">
          <MessageSquareText aria-hidden className="size-3.5" />
          {t('requests.description')}
        </h3>
        <p className="text-[0.9375rem] whitespace-pre-line">{r.description}</p>
      </div>

      <dl className="grid gap-5 sm:grid-cols-2">
        {preferred ? (
          <div>
            <dt className="eyebrow mb-1 text-subtle">{t('requests.preferred')}</dt>
            <dd className="font-semibold">{preferred}</dd>
          </div>
        ) : null}
        {r.property ? (
          <div>
            <dt className="eyebrow mb-1 text-subtle">{t('common.address')}</dt>
            <dd>
              <AddressLink address={r.property} multiline />
            </dd>
          </div>
        ) : null}
        {r.equipment ? (
          <div>
            <dt className="eyebrow mb-1 text-subtle">{t('requests.equipment')}</dt>
            <dd className="flex items-center gap-2">
              <Wrench aria-hidden className="size-4 text-subtle" />
              {[r.equipment.name ?? t(`equipment.type.${r.equipment.type}`), r.equipment.brand, r.equipment.model].filter(Boolean).join(' · ')}
            </dd>
          </div>
        ) : null}
        <div>
          <dt className="eyebrow mb-1 text-subtle">{t('requests.from')}</dt>
          <dd className="flex flex-col gap-1">
            <span className="flex items-center gap-1.5 font-semibold">
              <Smartphone aria-hidden className="size-4 text-subtle" />
              {r.portalUser?.name ?? r.customer.displayName}
            </span>
            {(r.portalUser?.phone ?? r.customer.phone) ? <PhoneLink phone={(r.portalUser?.phone ?? r.customer.phone)!} className="min-h-11" /> : null}
          </dd>
        </div>
      </dl>

      {r.status === 'declined' && r.declineReason ? (
        <p className="rounded-md border border-border bg-surface-2/60 px-4 py-3 text-sm text-muted">{t('requests.declineReason', { reason: r.declineReason })}</p>
      ) : null}

      <div className="flex flex-col-reverse gap-2 border-t border-border pt-5 sm:flex-row sm:flex-wrap sm:justify-end">
        <LinkButton to={`/customers/${r.customer.id}`} variant="ghost">
          {t('requests.openCustomer')}
        </LinkButton>
        {r.status === 'new' ? (
          <>
            <Button variant="outline" iconLeft={<ThumbsDown aria-hidden />} onClick={() => setDeclineOpen(true)}>
              {t('requests.decline')}
            </Button>
            <LinkButton to={`/jobs/new?request=${r.id}`} iconLeft={<CalendarPlus aria-hidden />}>
              {t('requests.convert')}
            </LinkButton>
          </>
        ) : r.jobId ? (
          <LinkButton to={`/jobs/${r.jobId}`} variant="secondary">
            {t('requests.viewJob')}
          </LinkButton>
        ) : null}
      </div>
      <DeclineDialog request={r} open={declineOpen} onClose={() => setDeclineOpen(false)} />
    </div>
  );
  return bare ? content : <Card padding="lg">{content}</Card>;
}

function DeclineDialog({ request, open, onClose }: { request: ServiceRequestDto; open: boolean; onClose: () => void }) {
  const t = useAppT();
  const toast = useToast();
  const decline = useDeclineRequest();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('requests.declineTitle')}
      description={t('requests.declineBody')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={!reason.trim()}
            loading={decline.isPending}
            onClick={async () => {
              try {
                await decline.mutateAsync({ id: request.id, reason: reason.trim() });
                toast.success(t('requests.declined'));
                onClose();
              } catch (err) {
                setError(errorMessage(err, t('common.errorRetry')));
              }
            }}
          >
            {t('requests.decline')}
          </Button>
        </>
      }
    >
      <Textarea label={t('common.reason')} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} error={error} required />
    </Dialog>
  );
}

