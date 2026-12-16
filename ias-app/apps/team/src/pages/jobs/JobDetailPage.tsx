import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  CalendarClock,
  Camera,
  ClipboardCheck,
  Clock,
  FilePlus2,
  FileText,
  KeyRound,
  Mail,
  MessageSquareText,
  MoonStar,
  Pencil,
  Phone,
  Receipt,
  Snowflake,
  XCircle,
  Zap,
  RotateCcw,
} from 'lucide-react';
import {
  AddressLink,
  Avatar,
  Badge,
  Button,
  ConfirmDialog,
  Card,
  CardHeader,
  Dialog,
  EmptyState,
  EquipmentCard,
  ErrorState,
  Input,
  MoneyText,
  PageHeader,
  PhoneLink,
  Select,
  Skeleton,
  StatusPill,
  Switch,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Textarea,
  Timeline,
  useFormatters,
  useToast,
} from '@ias/ui';
import {
  JOB_TYPES,
  checklistItemLabel,
  DEFAULT_READINGS,
  type FindingDto,
  type JobDetailDto,
  type JobType,
  type Refrigerant,
} from '@ias/shared';
import { useCancelJob, useJob, useJobTimeline, useReopenJob, useUpdateJob } from '../../api/jobs';
import { useCreateEstimate, useInvoiceFromJob, useJobInvoice } from '../../api/invoices';
import { useWho } from '../../auth/AuthProvider';
import { hasPermission } from '../../auth/logic';
import { AnimatedStatusPill } from '../../components/AnimatedStatusPill';
import { equipmentGlyphUrl } from '../../components/EquipmentGlyph';
import { LinkListItem } from '../../components/LinkListItem';
import { PhotoGrid } from '../../components/PhotoGrid';
import { ScheduleDialog } from '../../components/ScheduleDialog';
import { techColor } from '../../lib/colors';
import { errorMessage, isNotFound } from '../../lib/errors';
import { usePageTitle } from '../../lib/title';
import { useBack } from '../../lib/useBack';
import { NotFoundPage } from '../../shell/guards';
import { useAppT } from '../../i18n';

export function JobDetailPage() {
  const { id = '' } = useParams();
  const t = useAppT();
  const job = useJob(id);
  const back = useBack('/jobs', t('job.back'));
  usePageTitle(job.data ? `${job.data.displayNumber} ${job.data.summary}` : t('jobs.title'));

  if (job.isError && isNotFound(job.error)) return <NotFoundPage />;
  if (job.isError && !job.data)
    return (
      <>
        <PageHeader back={back} title={t('jobs.title')} />
        <ErrorState onRetry={() => void job.refetch()} retrying={job.isFetching} />
      </>
    );
  if (!job.data)
    return (
      <>
        <PageHeader back={back} title={<Skeleton className="h-9 w-80 max-w-full" />} eyebrow={<Skeleton className="h-3 w-24" />} />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-96 rounded-xl" />
          <Skeleton className="h-72 rounded-xl" />
        </div>
      </>
    );
  return <JobView job={job.data} back={back} />;
}

function JobView({ job, back }: { job: JobDetailDto; back: ReturnType<typeof useBack> }) {
  const t = useAppT();
  const f = useFormatters();
  const who = useWho();
  const canSchedule = hasPermission(who, 'jobs.schedule');
  const [tab, setTab] = useState('overview');
  const [dialog, setDialog] = useState<'schedule' | 'cancel' | 'edit' | 'afterHours' | 'reopen' | null>(null);
  const reopen = useReopenJob(job.id);
  const toast = useToast();
  const timeline = useJobTimeline(job.id);
  const open = job.status !== 'completed' && job.status !== 'canceled';
  const reschedulable = job.status === 'scheduled' || job.status === 'unscheduled';

  return (
    <>
      <PageHeader
        back={back}
        eyebrow={`${job.displayNumber} · ${t(`jobs.type.${job.type}`)}`}
        title={job.summary}
        meta={
          <>
            <AnimatedStatusPill kind="job" status={job.status} />
            {job.emergency ? (
              <Badge tone="danger" icon={Zap}>
                {t('jobs.emergency')}
              </Badge>
            ) : null}
            {job.afterHours ? (
              <Badge tone="violet" icon={MoonStar}>
                {t('job.afterHours')}
              </Badge>
            ) : null}
            {job.membership ? (
              <Badge tone="primary" icon={Snowflake}>
                {t(`membership.${job.membership.plan}`)}
              </Badge>
            ) : null}
          </>
        }
        actions={
          canSchedule && open ? (
            <>
              <Button variant="ghost" iconLeft={<Pencil aria-hidden />} onClick={() => setDialog('edit')}>
                {t('common.edit')}
              </Button>
              {job.status !== 'in_progress' ? (
                <Button variant="outline" iconLeft={<XCircle aria-hidden />} onClick={() => setDialog('cancel')}>
                  {t('job.cancel')}
                </Button>
              ) : null}
              {reschedulable ? (
                <Button iconLeft={<CalendarClock aria-hidden />} onClick={() => setDialog('schedule')}>
                  {job.window ? t('drawer.reschedule') : t('drawer.schedule')}
                </Button>
              ) : null}
            </>
          ) : null
        }
      />

      {job.status === 'canceled' ? (
        <div className="mb-5 flex flex-wrap items-start gap-3 rounded-lg border border-border bg-surface-2/60 px-4 py-3 text-sm">
          <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-subtle" />
          <div className="min-w-0 flex-1">
            <div className="font-semibold">{job.canceledAt ? t('job.canceledOn', { date: f.dateTime(job.canceledAt) }) : t('job.canceled')}</div>
            {job.cancelReason ? <p className="text-muted">{t('job.cancelReasonLabel', { reason: job.cancelReason })}</p> : null}
          </div>
          {canSchedule ? (
            // A cancellation by mistake (or a customer who calls back) must not force a new job.
            <Button variant="outline" size="sm" iconLeft={<RotateCcw aria-hidden />} onClick={() => setDialog('reopen')}>
              {t('job.reopen')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={dialog === 'reopen'}
        onClose={() => setDialog(null)}
        title={t('job.reopenTitle', { number: job.displayNumber })}
        description={t('job.reopenBody')}
        confirmLabel={t('job.reopen')}
        onConfirm={async () => {
          try {
            await reopen.mutateAsync();
            toast.success(t('job.reopened'));
          } catch (err) {
            toast.error(errorMessage(err, t('common.errorRetry')));
            throw err;
          }
        }}
      />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          <Tabs value={tab} onValueChange={setTab}>
            <TabList aria-label={t('job.details')} className="mb-5">
              <Tab value="overview">{t('job.overview')}</Tab>
              <Tab value="timeline" count={timeline.data?.items.length}>
                {t('job.timeline')}
              </Tab>
              <Tab value="findings" count={job.findings.length}>
                {t('job.findings')}
              </Tab>
              <Tab value="photos" count={job.photos.length}>
                {t('job.photos')}
              </Tab>
              <Tab value="money" count={job.estimates.length || undefined}>
                {t('job.money')}
              </Tab>
            </TabList>
            <TabPanel value="overview">
              <Overview job={job} />
            </TabPanel>
            <TabPanel value="timeline">
              <Card padding="lg">
                {timeline.isLoading ? (
                  <div className="grid gap-4">
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} className="h-12 w-full" />
                    ))}
                  </div>
                ) : timeline.data?.items.length ? (
                  <Timeline
                    highlightLatest={open}
                    items={[...timeline.data.items].reverse().map((e) => ({
                      id: e.id,
                      type: e.type,
                      time: e.at,
                      actor: e.staffName ?? undefined,
                      description: e.note ?? undefined,
                    }))}
                  />
                ) : (
                  <p className="text-sm text-muted">{t('job.noEvents')}</p>
                )}
              </Card>
            </TabPanel>
            <TabPanel value="findings">
              {job.findings.length ? (
                <div className="grid gap-4">
                  {job.findings.map((finding) => (
                    <FindingCard key={finding.id} finding={finding} job={job} />
                  ))}
                </div>
              ) : (
                <Card>
                  <EmptyState icon={ClipboardCheck} title={t('job.noFindings')} description={t('job.noFindingsBody')} size="sm" />
                </Card>
              )}
            </TabPanel>
            <TabPanel value="photos">
              {job.photos.length ? (
                <PhotoGrid photos={job.photos} />
              ) : (
                <Card>
                  <EmptyState icon={Camera} title={t('job.noPhotos')} description={t('job.noPhotosBody')} size="sm" />
                </Card>
              )}
            </TabPanel>
            <TabPanel value="money">
              <MoneyTab job={job} />
            </TabPanel>
          </Tabs>
        </div>
        <aside className="grid grid-cols-[minmax(0,1fr)] content-start gap-6">
          <CustomerCard job={job} />
          <CrewCard job={job} />
          <AfterHoursCard job={job} onChange={canSchedule && open ? () => setDialog('afterHours') : undefined} />
        </aside>
      </div>

      {dialog === 'schedule' ? <ScheduleDialog job={job} open onClose={() => setDialog(null)} /> : null}
      <CancelDialog job={job} open={dialog === 'cancel'} onClose={() => setDialog(null)} />
      {dialog === 'edit' ? <EditJobDialog job={job} onClose={() => setDialog(null)} /> : null}
      {dialog === 'afterHours' ? <AfterHoursDialog job={job} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

function Overview({ job }: { job: JobDetailDto }) {
  const t = useAppT();
  const f = useFormatters();
  return (
    <div className="grid gap-6">
      <Card padding="lg">
        <dl className="grid gap-5 sm:grid-cols-2">
          <div>
            <dt className="eyebrow mb-1.5 text-subtle">{t('job.window')}</dt>
            <dd className="flex items-center gap-2 font-semibold">
              <CalendarClock aria-hidden className="size-4 text-primary" />
              {job.window ? f.window(job.window.start, job.window.end) : <span className="text-warning">{t('job.notScheduled')}</span>}
            </dd>
          </div>
          <div>
            <dt className="eyebrow mb-1.5 text-subtle">{t('job.estimated')}</dt>
            <dd className="flex items-center gap-2 font-semibold">
              <Clock aria-hidden className="size-4 text-primary" />
              {job.estimatedMinutes < 60
                ? t('jobForm.minutes', { count: job.estimatedMinutes })
                : t('jobForm.hours', { count: Math.round((job.estimatedMinutes / 60) * 10) / 10 })}
            </dd>
          </div>
          {job.completedAt ? (
            <div>
              <dt className="eyebrow mb-1.5 text-subtle">{t('status.job.completed')}</dt>
              <dd className="font-semibold">{f.dateTime(job.completedAt)}</dd>
            </div>
          ) : null}
          <div>
            <dt className="eyebrow mb-1.5 text-subtle">{t('job.diagnostic')}</dt>
            <dd className="font-semibold">{job.diagnosticVisit ? t('common.yes') : t('common.no')}</dd>
          </div>
        </dl>
        {job.description ? (
          <div className="mt-6 border-t border-border pt-5">
            <h3 className="eyebrow mb-2 text-subtle">{t('job.description')}</h3>
            <p className="whitespace-pre-line text-[0.9375rem] text-fg">{job.description}</p>
          </div>
        ) : null}
        {job.workSummary ? (
          <div className="mt-6 rounded-lg border border-success/25 bg-success/8 p-4">
            <h3 className="eyebrow mb-2 text-success">{t('job.workSummary')}</h3>
            <p className="whitespace-pre-line text-[0.9375rem]">{job.workSummary}</p>
          </div>
        ) : null}
        {job.internalNotes ? (
          <div className="mt-6 rounded-lg border border-warning/25 bg-warning/8 p-4">
            <h3 className="eyebrow mb-2 text-warning">{t('job.internalNotes')}</h3>
            <p className="whitespace-pre-line text-sm">{job.internalNotes}</p>
          </div>
        ) : null}
      </Card>
      {job.equipment.length ? (
        <section aria-labelledby="job-equipment">
          <h2 id="job-equipment" className="mb-3 font-display text-heading font-normal">
            {t('job.equipment')}
          </h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-1 min-[1600px]:grid-cols-2">
            {job.equipment.map((e) => (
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
              />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function FindingCard({ finding, job }: { finding: FindingDto; job: JobDetailDto }) {
  const t = useAppT();
  const f = useFormatters();
  const { language } = useFormattersLanguage();
  const equipment = job.equipment.find((e) => e.id === finding.equipmentId);
  const readings = Object.entries(finding.readings);
  return (
    <Card padding="lg">
      <CardHeader
        title={equipment ? (equipment.name ?? t(`equipment.type.${equipment.type}`)) : t('job.findings')}
        description={f.dateTime(finding.createdAt)}
        action={
          <span className="flex flex-wrap items-center justify-end gap-2">
            <Badge size="sm" tone={finding.visibleToCustomer ? 'primary' : 'neutral'}>
              {finding.visibleToCustomer ? t('job.visibleToCustomer') : t('job.internalOnly')}
            </Badge>
            <StatusPill kind="finding" status={finding.overall} size="sm" />
          </span>
        }
      />
      {finding.checklist.length ? (
        <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {finding.checklist.map((item) => (
            <li key={item.item} className="flex items-start justify-between gap-3 border-b border-border/60 py-1.5 text-sm">
              <span className="min-w-0">
                <span className="block">{checklistItemLabel(item.item, language)}</span>
                {item.note ? <span className="block text-caption text-subtle">{item.note}</span> : null}
              </span>
              <StatusPill kind="finding" status={item.result} size="sm" />
            </li>
          ))}
        </ul>
      ) : null}
      {readings.length ? (
        <div className="mt-5">
          <h3 className="eyebrow mb-2 text-subtle">{t('job.readings')}</h3>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {readings.map(([key, value]) => {
              const template = DEFAULT_READINGS.find((r) => r.key === key);
              return (
                <div key={key} className="rounded-md border border-border bg-surface-2/50 px-3 py-2">
                  <dt className="truncate text-caption text-subtle">{template ? template.label[language] : key}</dt>
                  <dd className="font-semibold tabular-nums">
                    {value}
                    {template ? <span className="ml-1 text-caption text-subtle">{template.unit}</span> : null}
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>
      ) : null}
      {finding.notes ? <p className="mt-4 text-sm whitespace-pre-line text-muted">{finding.notes}</p> : null}
    </Card>
  );
}

function useFormattersLanguage() {
  const f = useFormatters();
  return { language: f.language };
}

function MoneyTab({ job }: { job: JobDetailDto }) {
  const t = useAppT();
  const f = useFormatters();
  const toast = useToast();
  const navigate = useNavigate();
  const who = useWho();
  const invoice = useJobInvoice(job.id, hasPermission(who, 'payments.collect'));
  const fromJob = useInvoiceFromJob();
  const createEstimate = useCreateEstimate();
  const [estimateOpen, setEstimateOpen] = useState(false);
  const [title, setTitle] = useState('');

  return (
    <div className="grid gap-6">
      <Card padding="none">
        <div className="p-4 pb-2 sm:p-5 sm:pb-2">
          <CardHeader
            className="mb-0"
            title={t('job.estimates')}
            action={
              hasPermission(who, 'estimates.write') && job.status !== 'canceled' ? (
                <Button size="sm" variant="secondary" iconLeft={<FilePlus2 aria-hidden />} onClick={() => setEstimateOpen(true)}>
                  {t('job.newEstimate')}
                </Button>
              ) : null
            }
          />
        </div>
        {job.estimates.length ? (
          <ul>
            {job.estimates.map((e) => (
              <LinkListItem
                key={e.id}
                to={`/estimates/${e.id}`}
                leading={
                  <span className="grid size-10 place-items-center rounded-[12px] bg-violet/14 text-violet">
                    <FileText aria-hidden className="size-5" />
                  </span>
                }
                title={e.title}
                subtitle={`${e.displayNumber} · ${f.date(e.createdAt, 'medium')}`}
                meta={<StatusPill kind="estimate" status={e.status} size="sm" />}
              />
            ))}
          </ul>
        ) : (
          <p className="px-5 pb-5 text-sm text-muted">{t('job.noEstimates')}</p>
        )}
      </Card>

      <Card padding="none">
        <div className="p-4 pb-2 sm:p-5 sm:pb-2">
          <CardHeader className="mb-0" title={t('job.invoice')} />
        </div>
        {invoice.isLoading ? (
          <div className="px-5 pb-5">
            <Skeleton className="h-14 w-full" />
          </div>
        ) : invoice.data ? (
          <ul>
            <LinkListItem
              to={`/invoices/${invoice.data.id}`}
              leading={
                <span className="grid size-10 place-items-center rounded-[12px] bg-gold/20 text-accent">
                  <Receipt aria-hidden className="size-5" />
                </span>
              }
              title={invoice.data.numberLabel}
              subtitle={invoice.data.issuedAt ? f.date(invoice.data.issuedAt, 'medium') : t('status.invoice.draft')}
              meta={
                <>
                  <MoneyText cents={invoice.data.totalCents} strong />
                  <StatusPill kind="invoice" status={invoice.data.status} size="sm" />
                </>
              }
            />
          </ul>
        ) : (
          <div className="flex flex-col gap-3 px-5 pb-5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted">{t('job.noInvoice')}</p>
            {job.status === 'completed' && hasPermission(who, 'invoices.write') ? (
              <Button
                size="sm"
                variant="secondary"
                loading={fromJob.isPending}
                iconLeft={<Receipt aria-hidden />}
                onClick={async () => {
                  try {
                    const result = await fromJob.mutateAsync({ jobId: job.id, input: { issue: false } });
                    if (result.invoice) {
                      toast.success(t('job.invoiceCreated'));
                      navigate(`/invoices/${result.invoice.id}`);
                    } else toast.info(t('job.nothingBillable'));
                  } catch (err) {
                    toast.error(errorMessage(err, t('common.errorRetry')));
                  }
                }}
              >
                {t('job.createInvoice')}
              </Button>
            ) : null}
          </div>
        )}
      </Card>

      <Dialog
        open={estimateOpen}
        onClose={() => setEstimateOpen(false)}
        title={t('job.newEstimate')}
        description={`${job.displayNumber} · ${job.customer.displayName}`}
        footer={
          <>
            <Button variant="outline" onClick={() => setEstimateOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              loading={createEstimate.isPending}
              disabled={!title.trim()}
              onClick={async () => {
                try {
                  const created = await createEstimate.mutateAsync({ jobId: job.id, title: title.trim() });
                  setEstimateOpen(false);
                  navigate(`/estimates/${created.id}`);
                } catch (err) {
                  toast.error(errorMessage(err, t('common.errorRetry')));
                }
              }}
            >
              {t('common.create')}
            </Button>
          </>
        }
      >
        <Input label={t('job.estimateTitle')} hint={t('job.estimateTitleHint')} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </Dialog>
    </div>
  );
}

function CustomerCard({ job }: { job: JobDetailDto }) {
  const t = useAppT();
  const c = job.customer;
  return (
    <Card padding="lg" variant="glass">
      <div className="flex items-center gap-3">
        <Avatar name={c.displayName} size="lg" decorative />
        <div className="min-w-0">
          <LinkListItemTitle to={`/customers/${c.id}`} name={c.displayName} />
          <div className="text-caption text-subtle">
            {t(c.type === 'commercial' ? 'common.commercial' : 'common.residential')} ·{' '}
            {c.language === 'es' ? t('common.speaksSpanish') : t('common.speaksEnglish')}
          </div>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2">
        {c.phone ? (
          <>
            <a href={`tel:${c.phone}`} className={quickAction}>
              <Phone aria-hidden className="size-5" />
              {t('job.call')}
            </a>
            <a href={`sms:${c.phone}`} className={quickAction}>
              <MessageSquareText aria-hidden className="size-5" />
              {t('job.text')}
            </a>
          </>
        ) : null}
        {c.email ? (
          <a href={`mailto:${c.email}`} className={quickAction}>
            <Mail aria-hidden className="size-5" />
            {t('common.email')}
          </a>
        ) : null}
      </div>
      <div className="mt-5 grid gap-2 text-sm">
        {c.phone ? <PhoneLink phone={c.phone} className="min-h-11 self-start" /> : null}
        <AddressLink address={job.property} multiline directions className="min-h-11" />
        {job.property.accessNotes ? (
          <div className="flex items-start gap-2 rounded-md border border-warning/25 bg-warning/8 px-3 py-2.5 text-warning">
            <KeyRound aria-hidden className="mt-0.5 size-4 shrink-0" />
            <div>
              <div className="text-micro font-bold tracking-wide uppercase">{t('drawer.accessNotes')}</div>
              <p className="whitespace-pre-line">{job.property.accessNotes}</p>
            </div>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

const quickAction =
  'flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-lg border border-border bg-surface-2/50 text-caption font-semibold text-fg transition-colors hover:bg-fg/6';

function LinkListItemTitle({ to, name }: { to: string; name: string }) {
  const navigate = useNavigate();
  return (
    <a
      href={to}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        navigate(to);
      }}
      className="-my-1.5 flex min-h-11 items-center truncate font-display text-lg text-fg hover:text-primary hover:underline"
    >
      {name}
    </a>
  );
}

function CrewCard({ job }: { job: JobDetailDto }) {
  const t = useAppT();
  return (
    <Card padding="lg">
      <CardHeader title={t('common.technicians')} />
      {job.technicians.length ? (
        <ul className="grid gap-3">
          {job.technicians.map((tech) => (
            <li key={tech.id} className="flex items-center gap-3">
              <Avatar name={tech.name} size="md" color={techColor(tech.color)} decorative />
              <span className="flex-1 font-semibold">{tech.name}</span>
              {tech.isLead ? <Badge tone="accent" size="sm">{t('job.leadTech')}</Badge> : null}
            </li>
          ))}
        </ul>
      ) : (
        <Badge tone="warning">{t('jobs.unassigned')}</Badge>
      )}
    </Card>
  );
}

function AfterHoursCard({ job, onChange }: { job: JobDetailDto; onChange?: (() => void) | undefined }) {
  const t = useAppT();
  return (
    <Card padding="lg">
      <CardHeader
        title={t('job.afterHoursOverride')}
        action={
          onChange && job.customer.type === 'residential' ? (
            <Button size="sm" variant="ghost" onClick={onChange}>
              {t('common.edit')}
            </Button>
          ) : null
        }
      />
      <div className="flex items-center gap-3">
        <span className={`grid size-10 place-items-center rounded-[12px] ${job.afterHours ? 'bg-violet/14 text-violet' : 'bg-fg/6 text-subtle'}`}>
          <MoonStar aria-hidden className="size-5" />
        </span>
        <div>
          <div className="font-semibold">{job.afterHours ? t('job.afterHoursOn') : t('job.afterHoursOff')}</div>
          <div className="text-caption text-subtle">{job.afterHoursOverridden ? t('job.afterHoursOverridden') : t('job.afterHoursAuto')}</div>
        </div>
      </div>
    </Card>
  );
}

function CancelDialog({ job, open, onClose }: { job: JobDetailDto; open: boolean; onClose: () => void }) {
  const t = useAppT();
  const toast = useToast();
  const cancel = useCancelJob(job.id);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      role="alertdialog"
      title={t('job.cancelTitle', { number: job.displayNumber })}
      description={t('job.cancelBody')}
      icon={
        <span className="grid size-12 place-items-center rounded-[14px] bg-danger/14 text-danger">
          <XCircle aria-hidden className="size-6" />
        </span>
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.back')}
          </Button>
          <Button
            variant="danger"
            loading={cancel.isPending}
            disabled={!reason.trim()}
            onClick={async () => {
              try {
                await cancel.mutateAsync(reason.trim());
                toast.success(t('job.canceled'));
                onClose();
              } catch (err) {
                setError(errorMessage(err, t('common.errorRetry')));
              }
            }}
          >
            {t('job.cancelConfirm')}
          </Button>
        </>
      }
    >
      <Textarea label={t('job.cancelReason')} value={reason} onChange={(e) => setReason(e.target.value)} error={error ?? undefined} rows={3} required />
    </Dialog>
  );
}

function EditJobDialog({ job, onClose }: { job: JobDetailDto; onClose: () => void }) {
  const t = useAppT();
  const toast = useToast();
  const update = useUpdateJob(job.id);
  const [form, setForm] = useState({
    type: job.type,
    summary: job.summary,
    description: job.description ?? '',
    internalNotes: job.internalNotes ?? '',
    emergency: job.emergency,
    diagnosticVisit: job.diagnosticVisit,
    estimatedMinutes: job.estimatedMinutes,
  });
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={t('job.editTitle', { number: job.displayNumber })}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={update.isPending}
            onClick={async () => {
              try {
                await update.mutateAsync({ ...form, description: form.description || null, internalNotes: form.internalNotes || null });
                toast.success(t('job.saved'));
                onClose();
              } catch (err) {
                setError(errorMessage(err, t('common.errorRetry')));
              }
            }}
          >
            {t('common.saveChanges')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label={t('jobForm.type')}
            value={form.type}
            onChange={(e) => set('type', e.target.value as JobType)}
            options={JOB_TYPES.map((v) => ({ value: v, label: t(`jobs.type.${v}`) }))}
          />
          <Select
            label={t('jobForm.duration')}
            value={String(form.estimatedMinutes)}
            onChange={(e) => set('estimatedMinutes', Number(e.target.value))}
            options={[30, 60, 90, 120, 180, 240, 360, 480].map((m) => ({
              value: String(m),
              label: m < 60 ? t('jobForm.minutes', { count: m }) : t('jobForm.hours', { count: m / 60 }),
            }))}
          />
        </div>
        <Input label={t('jobForm.summary')} value={form.summary} onChange={(e) => set('summary', e.target.value)} required />
        <Textarea label={t('jobForm.description')} value={form.description} onChange={(e) => set('description', e.target.value)} autoGrow rows={3} />
        <Textarea
          label={t('jobForm.internalNotes')}
          hint={t('jobForm.internalNotesHint')}
          value={form.internalNotes}
          onChange={(e) => set('internalNotes', e.target.value)}
          autoGrow
          rows={2}
        />
        <Switch label={t('jobForm.emergency')} description={t('jobForm.emergencyHint')} checked={form.emergency} onCheckedChange={(v) => set('emergency', v)} />
        <Switch label={t('jobForm.diagnostic')} description={t('jobForm.diagnosticHint')} checked={form.diagnosticVisit} onCheckedChange={(v) => set('diagnosticVisit', v)} />
        {error ? (
          <p role="alert" className="rounded-md border border-danger/25 bg-danger/10 px-3.5 py-3 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Office override of the after-hours fee, with the reason kept in the job's internal notes (the API audits the change). */
function AfterHoursDialog({ job, onClose }: { job: JobDetailDto; onClose: () => void }) {
  const t = useAppT();
  const f = useFormatters();
  const toast = useToast();
  const who = useWho();
  const update = useUpdateJob(job.id);
  const [charge, setCharge] = useState(job.afterHours);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('job.afterHoursDialogTitle')}
      description={t('job.afterHoursDialogBody')}
      icon={
        <span className="grid size-12 place-items-center rounded-[14px] bg-violet/14 text-violet">
          <MoonStar aria-hidden className="size-6" />
        </span>
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={update.isPending}
            disabled={note.trim().length < 3}
            onClick={async () => {
              const line = `[${f.dateTime(new Date())}] ${who.name}: ${t('job.afterHoursOverride')} → ${
                charge ? t('job.afterHoursOn') : t('job.afterHoursOff')
              }. ${note.trim()}`;
              try {
                await update.mutateAsync({
                  afterHours: charge,
                  internalNotes: [job.internalNotes, line].filter(Boolean).join('\n'),
                });
                toast.success(t('job.afterHoursSaved'));
                onClose();
              } catch (err) {
                setError(errorMessage(err, t('common.errorRetry')));
              }
            }}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Switch label={t('job.afterHoursCharge')} checked={charge} onCheckedChange={setCharge} />
        <Textarea label={t('job.afterHoursNote')} value={note} onChange={(e) => setNote(e.target.value)} rows={3} required error={error ?? undefined} />
      </div>
    </Dialog>
  );
}
