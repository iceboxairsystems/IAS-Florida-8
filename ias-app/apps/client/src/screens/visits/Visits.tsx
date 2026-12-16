import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CalendarCheck, CalendarPlus, History, Inbox, X } from 'lucide-react';
import type { PortalServiceRequestDto } from '@ias/shared';
import { Button, ConfirmDialog, EmptyState, LoadMore, StatusPill, Tab, TabList, TabPanel, Tabs, addressToString, buttonClasses, cn, useFormatters, useT, useToast } from '@ias/ui';
import { useCancelRequest, useRequests, useVisits } from '../../api/visits';
import { Rise, Stagger } from '../../components/motion/Reveal';
import { Page } from '../../components/Page';
import { CardSkeletons, LoadError, useErrorMessage } from '../../components/QueryState';
import { VisitCard } from '../../components/VisitCard';
import { preferredTimesOf } from '../../lib/preferredTimes';
import { useAppT } from '../../i18n';

const TABS = ['upcoming', 'past', 'requests'] as const;
type TabId = (typeof TABS)[number];

export function VisitsScreen() {
  const t = useAppT();
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: TabId = (TABS as readonly string[]).includes(raw ?? '') ? (raw as TabId) : 'upcoming';
  const upcoming = useVisits('upcoming', { live: true });
  const requests = useRequests();
  const openRequests = requests.items.filter((r) => r.status === 'new').length;

  return (
    <Page
      title={t('visits.title')}
      subtitle={t('visits.subtitle')}
      actions={
        <Link to="/request" className={buttonClasses({})}>
          <CalendarPlus aria-hidden />
          {t('home.requestVisit')}
        </Link>
      }
    >
      <Tabs value={tab} onValueChange={(value) => setParams(value === 'upcoming' ? {} : { tab: value }, { replace: true })}>
        <TabList aria-label={t('visits.title')}>
          <Tab value="upcoming" count={upcoming.items.length || undefined}>
            {t('visits.tab.upcoming')}
          </Tab>
          <Tab value="past">{t('visits.tab.past')}</Tab>
          <Tab value="requests" count={openRequests || undefined}>
            {t('visits.tab.requests')}
          </Tab>
        </TabList>
        <TabPanel value="upcoming">
          <VisitList scope="upcoming" query={upcoming} />
        </TabPanel>
        <TabPanel value="past">
          <PastVisits />
        </TabPanel>
        <TabPanel value="requests">
          <RequestList query={requests} />
        </TabPanel>
      </Tabs>
    </Page>
  );
}

function PastVisits() {
  const query = useVisits('past');
  return <VisitList scope="past" query={query} />;
}

function VisitList({ scope, query }: { scope: 'upcoming' | 'past'; query: ReturnType<typeof useVisits> }) {
  const t = useAppT();
  if (query.isPending) return <CardSkeletons count={2} itemClassName="h-60" />;
  if (query.isError) return <LoadError error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  if (!query.items.length) {
    return (
      <EmptyState
        icon={scope === 'upcoming' ? CalendarCheck : History}
        title={t(scope === 'upcoming' ? 'visits.empty.upcoming.title' : 'visits.empty.past.title')}
        description={t(scope === 'upcoming' ? 'visits.empty.upcoming.body' : 'visits.empty.past.body')}
        action={
          scope === 'upcoming' ? (
            <Link to="/request" className={buttonClasses({})}>
              {t('home.requestVisit')}
            </Link>
          ) : undefined
        }
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <Stagger stagger={0.08} className="grid gap-4 md:grid-cols-2">
        {query.items.map((visit, index) => (
          <Rise key={visit.id} className={cn('flex min-w-0', scope === 'upcoming' && index === 0 && 'aura-ice')}>
            <VisitCard visit={visit} emphasis={scope === 'upcoming' && index === 0} className="w-full" />
          </Rise>
        ))}
      </Stagger>
      {query.hasNextPage ? (
        <LoadMore onLoadMore={() => void query.fetchNextPage()} loading={query.isFetchingNextPage} hasMore />
      ) : null}
    </div>
  );
}

function RequestList({ query }: { query: ReturnType<typeof useRequests> }) {
  const t = useAppT();
  if (query.isPending) return <CardSkeletons count={2} itemClassName="h-36" />;
  if (query.isError) return <LoadError error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  if (!query.items.length) {
    return (
      <EmptyState
        icon={Inbox}
        title={t('visits.empty.requests.title')}
        description={t('visits.empty.requests.body')}
        action={
          <Link to="/request" className={buttonClasses({})}>
            {t('home.requestVisit')}
          </Link>
        }
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <Stagger as="ul" stagger={0.08} className="grid gap-4 md:grid-cols-2">
        {query.items.map((request) => (
          <RequestCard key={request.id} request={request} />
        ))}
      </Stagger>
      {query.hasNextPage ? (
        <LoadMore onLoadMore={() => void query.fetchNextPage()} loading={query.isFetchingNextPage} hasMore />
      ) : null}
    </div>
  );
}

function RequestCard({ request }: { request: PortalServiceRequestDto }) {
  const t = useAppT();
  const ui = useT();
  const f = useFormatters();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const cancel = useCancelRequest();
  const [confirming, setConfirming] = useState(false);
  // Choices are stored as keys and translated here; the note is the person's own words.
  const times = preferredTimesOf(request);
  const timesText = [...times.slots.map((slot) => t(`request.time.${slot}`)), ...(times.note ? [times.note] : [])].join(' · ');

  return (
    <Rise as="li" className="surface-lift flex flex-col gap-3 rounded-xl border border-border bg-surface-1 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill kind="serviceRequest" status={request.status} />
        <span className="text-sm font-semibold text-fg">{t(`request.kind.${request.kind}`)}</span>
        <span className="ml-auto text-caption text-subtle">{t('requests.sentOn', { date: f.date(request.createdAt, 'medium') })}</span>
      </div>
      <p className="line-clamp-3 text-[0.9375rem] leading-relaxed text-fg">{request.description}</p>
      <dl className="flex flex-col gap-1 text-sm text-muted">
        {request.property ? (
          <div>
            <dt className="sr-only">{t('common.address')}</dt>
            <dd className="truncate">{addressToString(request.property)}</dd>
          </div>
        ) : null}
        {request.equipment ? (
          <div>
            <dt className="sr-only">{t('common.equipment')}</dt>
            <dd>{request.equipment.name ?? ui(`equipment.type.${request.equipment.type}`)}</dd>
          </div>
        ) : null}
        {timesText ? (
          <div>
            <dt className="sr-only">{t('request.times')}</dt>
            <dd>{t('requests.preferred', { times: timesText })}</dd>
          </div>
        ) : null}
        {request.status === 'declined' && request.declineReason ? (
          <div>
            <dt className="sr-only">{t('common.status')}</dt>
            <dd className="text-danger">{t('requests.declined', { reason: request.declineReason })}</dd>
          </div>
        ) : null}
      </dl>
      {request.jobId || request.status === 'new' ? (
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          {request.jobId ? (
            <Link to={`/visits/${request.jobId}`} className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
              {t('requests.scheduledVisit')}
            </Link>
          ) : null}
          {request.status === 'new' ? (
            <Button variant="ghost" size="sm" iconLeft={<X aria-hidden />} onClick={() => setConfirming(true)}>
              {t('requests.cancel')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t('requests.cancel.title')}
        description={t('requests.cancel.body')}
        confirmLabel={t('requests.cancel.confirm')}
        cancelLabel={t('requests.cancel.keep')}
        danger
        onConfirm={async () => {
          try {
            await cancel.mutateAsync(request.id);
            toast.success(t('requests.canceled'));
            setConfirming(false);
          } catch (error) {
            toast.error(errorMessage(error));
          }
        }}
      />
    </Rise>
  );
}
