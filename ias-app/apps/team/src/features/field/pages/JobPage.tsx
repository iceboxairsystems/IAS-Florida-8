import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { Camera, ClipboardList, FileSignature, History, Receipt, Zap } from 'lucide-react';
import type { JobDetailDto } from '@ias/shared';
import {
  Badge,
  Card,
  ErrorState,
  PageHeader,
  Skeleton,
  Stepper,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  cn,
  useFormatters,
  useIsDesktop,
} from '@ias/ui';
import { AnimatedStatusPill } from '../../../components/AnimatedStatusPill';
import { isNotFound } from '../../../lib/errors';
import { useJob } from '../api';
import { ActivityTab } from '../components/ActivityTab';
import { CustomerPanel } from '../components/CustomerPanel';
import { EquipmentTab } from '../components/EquipmentTab';
import { EstimateTab } from '../components/EstimateTab';
import { InvoiceTab } from '../components/InvoiceTab';
import { JobActions } from '../components/JobActions';
import { PhotosTab } from '../components/PhotosTab';
import { useFieldT } from '../i18n';
import { isPaused, stepIndex } from '../jobState';
import { usePhotoUploads } from '../usePhotoUploads';
import { usePageTitle } from '../../../lib/title';

const TABS = ['equipment', 'photos', 'estimate', 'invoice', 'activity'] as const;
type TabId = (typeof TABS)[number];

export function JobPage() {
  const { id = '' } = useParams();
  const t = useFieldT();
  const job = useJob(id);
  usePageTitle(job.data ? `${job.data.displayNumber} ${job.data.summary}` : null);

  if (job.isPending) {
    return (
      <div
        className="mx-auto flex w-full max-w-6xl flex-col gap-4"
        aria-busy="true"
        aria-label={t('field.loading')}
      >
        <Skeleton className="h-6 w-28 rounded-md" />
        <Skeleton className="h-10 w-3/4 rounded-md" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-14 rounded-pill" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }
  if (job.isError) {
    return (
      <ErrorState
        title={isNotFound(job.error) ? t('field.job.notFound') : undefined}
        description={isNotFound(job.error) ? t('field.job.notFoundHint') : undefined}
        onRetry={isNotFound(job.error) ? undefined : () => void job.refetch()}
        retrying={job.isFetching}
      />
    );
  }
  return <JobScreen job={job.data} />;
}

function JobScreen({ job }: { job: JobDetailDto }) {
  const t = useFieldT();
  const f = useFormatters();
  const desktop = useIsDesktop();
  const [params, setParams] = useSearchParams();
  const uploads = usePhotoUploads(job.id, t('field.photos.failed'), t('field.photos.offline'));
  const [invoiceId, setInvoiceId] = useState<string | null>(null);
  const requested = params.get('tab') as TabId | null;
  const tab: TabId =
    requested && TABS.includes(requested)
      ? requested
      : job.status === 'completed'
        ? 'invoice'
        : 'equipment';
  const setTab = (value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', value);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );

  const onSite = job.status === 'in_progress' || job.status === 'completed';
  const time = (iso: string | null) => (iso ? f.time(iso) : undefined);
  const steps = [
    {
      id: 'scheduled',
      label: t('field.step.scheduled'),
      description: job.window ? f.timeRange(job.window.start, job.window.end) : undefined,
    },
    { id: 'en_route', label: t('field.step.enRoute'), description: time(job.enRouteAt) },
    {
      id: 'working',
      label: isPaused(job) ? t('field.step.paused') : t('field.step.working'),
      description: job.startedAt
        ? t('field.step.since', { time: f.time(job.startedAt) })
        : undefined,
    },
    { id: 'done', label: t('field.step.done'), description: time(job.completedAt) },
  ];

  const actions = (
    <JobActions
      job={job}
      layout={desktop ? 'inline' : 'bar'}
      pendingUploads={uploads.pendingCount}
      onCompleted={(result) => {
        if (result.invoiceId) setInvoiceId(result.invoiceId);
        setTab('invoice');
      }}
    />
  );

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col">
      <PageHeader
        back={{ href: '/field', label: t('field.nav.myDay') }}
        eyebrow={`${job.displayNumber} · ${t(`field.type.${job.type}`)}`}
        title={job.summary}
        meta={
          <span className="flex flex-wrap items-center gap-1.5">
            <AnimatedStatusPill kind="job" status={job.status} />
            {isPaused(job) ? (
              <Badge tone="warning" dot>
                {t('field.badge.paused')}
              </Badge>
            ) : null}
            {job.emergency ? (
              <Badge tone="danger" variant="solid" icon={<Zap aria-hidden />}>
                {t('field.badge.emergency')}
              </Badge>
            ) : null}
            {job.afterHours ? <Badge tone="warning">{t('field.badge.afterHours')}</Badge> : null}
          </span>
        }
        subtitle={`${job.window ? f.window(job.window.start, job.window.end) : t('field.job.noWindow')} · ${job.customer.displayName}`}
        actions={desktop ? actions : undefined}
      >
        {job.status !== 'canceled' ? (
          <Card padding="sm" className="ias-stepper-spring px-2 py-4 sm:px-6">
            <Stepper aria-label={t('field.step.label')} current={stepIndex(job)} steps={steps} />
          </Card>
        ) : (
          <Card padding="sm" className="border-danger/30 bg-danger/8 text-sm text-fg">
            <strong>{t('field.job.canceled')}</strong>
            {job.cancelReason ? <span className="text-muted"> · {job.cancelReason}</span> : null}
          </Card>
        )}
      </PageHeader>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* Phones: before arriving the customer card comes first (directions, access notes); on site, the work does. */}
        <div className={cn('min-w-0 lg:order-1', onSite ? 'order-1' : 'order-2')}>
          <Tabs value={tab} onValueChange={setTab}>
            <TabList aria-label={t('field.tabs.label')}>
              <Tab
                value="equipment"
                icon={<ClipboardList aria-hidden />}
                count={job.findings.length || undefined}
              >
                {t('field.tabs.equipment')}
              </Tab>
              <Tab
                value="photos"
                icon={<Camera aria-hidden />}
                count={job.photos.length + uploads.items.length || undefined}
              >
                {t('field.tabs.photos')}
              </Tab>
              <Tab
                value="estimate"
                icon={<FileSignature aria-hidden />}
                count={job.estimates.length || undefined}
              >
                {t('field.tabs.estimate')}
              </Tab>
              <Tab value="invoice" icon={<Receipt aria-hidden />}>
                {t('field.tabs.invoice')}
              </Tab>
              <Tab value="activity" icon={<History aria-hidden />}>
                {t('field.tabs.activity')}
              </Tab>
            </TabList>
            <TabPanel value="equipment" className="pt-4">
              <EquipmentTab job={job} />
            </TabPanel>
            <TabPanel value="photos" className="pt-4">
              <PhotosTab job={job} uploads={uploads} />
            </TabPanel>
            <TabPanel value="estimate" className="pt-4">
              <EstimateTab job={job} />
            </TabPanel>
            <TabPanel value="invoice" className="pt-4">
              <InvoiceTab job={job} invoiceId={invoiceId} />
            </TabPanel>
            <TabPanel value="activity" className="pt-4">
              <ActivityTab jobId={job.id} />
            </TabPanel>
          </Tabs>
        </div>
        <aside className={cn('lg:order-2', onSite ? 'order-2' : 'order-1')}>
          <CustomerPanel job={job} className="lg:sticky lg:top-24" />
        </aside>
      </div>

      {!desktop ? actions : null}
    </div>
  );
}
