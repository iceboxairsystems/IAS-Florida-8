import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Building2, Home, Inbox, MapPin, Snowflake, UserPlus } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Combobox,
  DateInput,
  Input,
  PageHeader,
  RadioCards,
  SegmentedControl,
  Select,
  Skeleton,
  Switch,
  Textarea,
  TimeWindowPicker,
  useFormatters,
  useI18n,
  useToast,
  type TimeWindow,
} from '@ias/ui';
import {
  JOB_TYPES,
  createJobSchema,
  preferredTimesText,
  type CustomerListItemDto,
  type JobType,
  type ScheduleResultDto,
  type ServiceRequestKind,
} from '@ias/shared';
import { searchCustomers, useCustomer, useRequest } from '../../api/customers';
import { useCreateJob, useTechnicians } from '../../api/jobs';
import { useConflictCheck, useForceableBooking, useSettings } from '../../api/schedule';
import { LinkButton } from '../../components/LinkButton';
import { ScheduleCheckStatus } from '../../components/ScheduleDialog';
import { ConflictDialog, ConflictPanel, useWarningText } from '../../components/ScheduleWarnings';
import { TechnicianPicker } from '../../components/TechnicianPicker';
import { apiFieldErrors, errorMessage, zodFieldErrors, type FieldErrors } from '../../lib/errors';
import { addMinutesToClock, todayLocal, zonedToUtc } from '../../lib/time';
import { usePageTitle } from '../../lib/title';
import { useBack } from '../../lib/useBack';
import { useAppT } from '../../i18n';

const KIND_TO_TYPE: Record<ServiceRequestKind, JobType> = {
  repair: 'service_call',
  maintenance: 'maintenance',
  installation: 'estimate_visit',
  emergency: 'emergency',
  estimate: 'estimate_visit',
  other: 'service_call',
};

const DURATIONS = [30, 60, 90, 120, 180, 240, 360, 480];

export function NewJobPage() {
  const t = useAppT();
  const { language } = useI18n();
  const warningText = useWarningText();
  const toast = useToast();
  const navigate = useNavigate();
  usePageTitle(t('jobForm.title'));
  const back = useBack('/jobs', t('job.back'));
  const [params] = useSearchParams();
  const requestId = params.get('request');
  const request = useRequest(requestId);
  const settings = useSettings();
  const technicians = useTechnicians();
  const create = useCreateJob();
  const booking = useForceableBooking();

  const [customer, setCustomer] = useState<Pick<CustomerListItemDto, 'id' | 'displayName' | 'type'> | null>(null);
  const [customerId, setCustomerId] = useState<string | null>(params.get('customer'));
  const detail = useCustomer(customerId);
  const [propertyId, setPropertyId] = useState<string | null>(params.get('property'));
  const [type, setType] = useState<JobType>((params.get('type') as JobType) || 'service_call');
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [internalNotes, setInternalNotes] = useState('');
  const [emergency, setEmergency] = useState(false);
  const [diagnostic, setDiagnostic] = useState(true);
  const [diagnosticTouched, setDiagnosticTouched] = useState(false);
  const [membershipId, setMembershipId] = useState<string>(params.get('membership') ?? '');
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [date, setDate] = useState(params.get('date') ?? todayLocal());
  const [window, setWindow] = useState<TimeWindow | null>(null);
  const [minutes, setMinutes] = useState(60);
  const [techIds, setTechIds] = useState<string[]>(params.get('tech') ? [params.get('tech')!] : []);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  // Window from a slot click (?time=HH:MM): default arrival window length from settings.
  useEffect(() => {
    const time = params.get('time');
    if (!time || window) return;
    const length = settings.data?.settings.defaultArrivalWindowMinutes ?? 120;
    setWindow({ start: time, end: addMinutesToClock(time, length) });
  }, [params, settings.data, window]);

  // Prefill from a service request.
  useEffect(() => {
    const r = request.data;
    if (!r) return;
    setCustomer({ id: r.customer.id, displayName: r.customer.displayName, type: r.customer.type });
    setCustomerId(r.customer.id);
    if (r.property) setPropertyId(r.property.propertyId);
    const mapped = KIND_TO_TYPE[r.kind];
    setType(r.customer.type === 'commercial' && mapped === 'maintenance' ? 'commercial_maintenance' : mapped);
    setEmergency(r.kind === 'emergency');
    setSummary(r.description.split('\n')[0]!.slice(0, 120));
    // The preferred times come as stable keys: written into the job in the office's language.
    const preferred = preferredTimesText({ slots: r.preferredTimeSlots, note: r.preferredTimesNote }, language);
    setDescription([r.description, preferred ? `${t('requests.preferred')}: ${preferred}` : null].filter(Boolean).join('\n\n'));
  }, [request.data, t, language]);

  // Pick the customer's first active address automatically.
  const properties = useMemo(() => (detail.data?.properties ?? []).filter((p) => !p.archivedAt), [detail.data]);
  useEffect(() => {
    if (!detail.data) return;
    if (!customer) setCustomer({ id: detail.data.id, displayName: detail.data.displayName, type: detail.data.type });
    if (!propertyId || !properties.some((p) => p.id === propertyId)) setPropertyId(properties[0]?.id ?? null);
  }, [detail.data, properties, propertyId, customer]);

  // Diagnostic default follows the type until the user changes it.
  useEffect(() => {
    if (!diagnosticTouched) setDiagnostic(type === 'service_call' || type === 'emergency');
    if (type === 'emergency') setEmergency(true);
  }, [type, diagnosticTouched]);

  const start = when === 'now' && window ? zonedToUtc(date, window.start) : null;
  const end = when === 'now' && window ? zonedToUtc(date, window.end) : null;
  const check = useConflictCheck({ start, end, technicianIds: techIds, emergency, estimatedMinutes: minutes });
  const memberships = (detail.data?.memberships ?? []).filter((m) => m.status !== 'canceled');

  const finish = (result: ScheduleResultDto | null) => {
    if (!result) return;
    booking.clear();
    toast.success(t('jobForm.created', { number: result.job.displayNumber }));
    for (const w of result.warnings) toast.info(t('warning.title'), warningText(w));
    navigate(`/jobs/${result.job.id}`, { replace: true });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const input = {
      customerId: customerId ?? '',
      propertyId: propertyId ?? '',
      type,
      summary,
      description: description || undefined,
      internalNotes: internalNotes || undefined,
      emergency,
      diagnosticVisit: diagnostic,
      estimatedMinutes: minutes,
      ...(start && end ? { window: { start, end } } : {}),
      ...(when === 'now' && techIds.length ? { technicianIds: techIds } : {}),
      ...(requestId ? { serviceRequestId: requestId } : {}),
      ...(membershipId ? { membershipId } : {}),
    };
    const parsed = createJobSchema.safeParse(input);
    if (!parsed.success) {
      const fieldErrors = zodFieldErrors(parsed.error);
      if (fieldErrors.customerId) fieldErrors.customerId = t('jobForm.chooseCustomer');
      setErrors(fieldErrors);
      return;
    }
    setErrors({});
    try {
      const known = parsed.data.window && parsed.data.technicianIds?.length ? (check.data?.conflicts ?? []) : [];
      finish(await booking.run((force) => create.mutateAsync({ ...parsed.data, ...(force ? { force: true } : {}) }), known));
    } catch (err) {
      setErrors(apiFieldErrors(err));
      setFormError(errorMessage(err, t('common.errorRetry')));
    }
  };

  return (
    <>
      <PageHeader back={back} title={t('jobForm.title')} subtitle={t('jobForm.subtitle')} />
      {requestId ? (
        <div className="mb-5 flex items-start gap-3 rounded-lg border border-accent/30 bg-accent/8 px-4 py-3 text-sm">
          <Inbox aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
          <div className="min-w-0">
            <div className="font-semibold text-accent">{t('jobForm.fromRequest')}</div>
            {request.data ? <p className="mt-0.5 line-clamp-2 text-muted">{request.data.description}</p> : <Skeleton className="mt-1 h-4 w-64" />}
          </div>
        </div>
      ) : null}
      <form onSubmit={submit} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-6">
          {/* Customer & address */}
          <Card padding="lg">
            <CardHeader title={t('jobForm.customer')} />
            <div className="grid gap-4">
              <Combobox<Pick<CustomerListItemDto, 'id' | 'displayName' | 'type'> & Partial<CustomerListItemDto>>
                label={t('jobForm.customer')}
                hideLabel
                placeholder={t('jobForm.customerPlaceholder')}
                value={customer}
                onChange={(c) => {
                  setCustomer(c);
                  setCustomerId(c?.id ?? null);
                  setPropertyId(null);
                  setMembershipId('');
                }}
                loadOptions={(q) => searchCustomers(q)}
                getOptionKey={(c) => c.id}
                getOptionLabel={(c) => c.displayName}
                getOptionDescription={(c) =>
                  [c.primaryAddress ? `${c.primaryAddress.line1}, ${c.primaryAddress.city}` : null, c.phone].filter(Boolean).join(' · ')
                }
                onCreate={() => navigate('/customers/new?then=job')}
                createLabel={() => t('jobForm.newCustomer')}
                error={errors.customerId}
                required
              />
              {customerId ? (
                detail.isLoading ? (
                  <Skeleton className="h-24 w-full rounded-lg" />
                ) : properties.length ? (
                  <RadioCards
                    legend={t('jobForm.property')}
                    value={propertyId}
                    onChange={setPropertyId}
                    columns={properties.length > 1 ? 2 : 1}
                    error={errors.propertyId}
                    options={properties.map((p) => ({
                      value: p.id,
                      icon: detail.data?.type === 'commercial' ? Building2 : Home,
                      title: p.label ?? p.line1,
                      description: `${p.line1}${p.line2 ? `, ${p.line2}` : ''}, ${p.city} ${p.zip}`,
                      aside: p.equipment.length ? <Badge size="sm">{t('customers.equipmentCount', { count: p.equipment.length })}</Badge> : undefined,
                    }))}
                  />
                ) : (
                  <div className="flex items-center gap-3 rounded-md border border-warning/30 bg-warning/8 px-4 py-3 text-sm text-warning">
                    <MapPin aria-hidden className="size-4 shrink-0" />
                    <span className="flex-1">{t('jobForm.noProperties')}</span>
                    <LinkButton to={`/customers/${customerId}`} size="sm" variant="secondary">
                      {t('requests.openCustomer')}
                    </LinkButton>
                  </div>
                )
              ) : (
                <button
                  type="button"
                  onClick={() => navigate('/customers/new?then=job')}
                  className="-my-2.5 inline-flex min-h-11 items-center gap-2 justify-self-start text-sm font-semibold text-primary hover:underline"
                >
                  <UserPlus aria-hidden className="size-4" />
                  {t('jobForm.newCustomer')}
                </button>
              )}
            </div>
          </Card>

          {/* The visit */}
          <Card padding="lg">
            <CardHeader title={t('job.details')} />
            <div className="grid gap-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Select
                  label={t('jobForm.type')}
                  value={type}
                  onChange={(e) => setType(e.target.value as JobType)}
                  options={JOB_TYPES.map((v) => ({ value: v, label: t(`jobs.type.${v}`) }))}
                />
                <Select
                  label={t('jobForm.duration')}
                  value={String(minutes)}
                  onChange={(e) => setMinutes(Number(e.target.value))}
                  options={DURATIONS.map((m) => ({
                    value: String(m),
                    label: m < 60 ? t('jobForm.minutes', { count: m }) : t('jobForm.hours', { count: m / 60 }),
                  }))}
                />
              </div>
              <Input
                label={t('jobForm.summary')}
                hint={t('jobForm.summaryHint')}
                value={summary}
                maxLength={200}
                onChange={(e) => setSummary(e.target.value)}
                error={errors.summary}
                required
              />
              <Textarea label={t('jobForm.description')} value={description} onChange={(e) => setDescription(e.target.value)} autoGrow optional rows={3} />
              <Textarea
                label={t('jobForm.internalNotes')}
                hint={t('jobForm.internalNotesHint')}
                value={internalNotes}
                onChange={(e) => setInternalNotes(e.target.value)}
                autoGrow
                optional
                rows={2}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <Card variant="outline" padding="sm">
                  <Switch label={t('jobForm.emergency')} description={t('jobForm.emergencyHint')} checked={emergency} onCheckedChange={setEmergency} />
                </Card>
                <Card variant="outline" padding="sm">
                  <Switch
                    label={t('jobForm.diagnostic')}
                    description={t('jobForm.diagnosticHint')}
                    checked={diagnostic}
                    onCheckedChange={(v) => {
                      setDiagnosticTouched(true);
                      setDiagnostic(v);
                    }}
                  />
                </Card>
              </div>
              {memberships.length ? (
                <Select
                  label={t('jobForm.membership')}
                  leading={<Snowflake aria-hidden className="size-4" />}
                  value={membershipId}
                  onChange={(e) => setMembershipId(e.target.value)}
                  options={[
                    { value: '', label: t('common.none') },
                    ...memberships.map((m) => ({ value: m.id, label: `${t(`membership.${m.plan}`)} · ${t(`status.membership.${m.status}`)}` })),
                  ]}
                  optional
                />
              ) : null}
            </div>
          </Card>

          {/* When & who */}
          <Card padding="lg">
            <CardHeader
              // The title keeps a minimum width so the segmented control wraps under it on phones instead of covering it.
              className="flex-wrap [&>div:first-child]:min-w-28"
              title={t('jobForm.when')}
              action={
                <SegmentedControl
                  aria-label={t('jobForm.when')}
                  size="sm"
                  value={when}
                  onChange={setWhen}
                  options={[
                    { value: 'now', label: t('jobForm.scheduleNow') },
                    { value: 'later', label: t('jobForm.leaveUnscheduled') },
                  ]}
                />
              }
            />
            {when === 'now' ? (
              <div className="grid gap-5">
                <DateInput label={t('jobForm.date')} value={date} onChange={setDate} shortcuts required />
                <TimeWindowPicker label={t('drawer.window')} value={window} onChange={setWindow} error={errors['window.end']} />
                <TechnicianPicker
                  technicians={technicians.data}
                  loading={technicians.isLoading}
                  value={techIds}
                  onChange={setTechIds}
                  hint={t('jobForm.techniciansHint')}
                  error={errors.technicianIds}
                />
                <ScheduleCheckStatus loading={check.isFetching} ready={Boolean(check.data)} conflicts={check.data?.conflicts.length ?? 0} techs={techIds.length} />
                <ConflictPanel conflicts={check.data?.conflicts ?? []} warnings={check.data?.warnings ?? []} />
              </div>
            ) : (
              <p className="text-sm text-muted">{t('jobForm.unscheduledHint')}</p>
            )}
          </Card>
        </div>

        {/* Summary + submit */}
        <aside className="xl:sticky xl:top-24 xl:self-start">
          <Card variant="glass" padding="lg">
            <div className="eyebrow mb-2 text-accent">{t('jobForm.title')}</div>
            <div className="font-display text-heading leading-snug">{summary || t('jobForm.summary')}</div>
            <dl className="mt-4 grid gap-3 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-subtle">{t('jobForm.customer')}</dt>
                <dd className="text-right font-semibold">{customer?.displayName ?? '—'}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-subtle">{t('jobForm.type')}</dt>
                <dd className="text-right font-semibold">{t(`jobs.type.${type}`)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-subtle">{t('jobForm.when')}</dt>
                <dd className="text-right font-semibold">
                  {when === 'now' && start && end ? <WhenLabel start={start} end={end} /> : t('jobs.noDate')}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-subtle">{t('jobForm.technicians')}</dt>
                <dd className="text-right font-semibold">
                  {when === 'now' && techIds.length
                    ? techIds.map((id) => technicians.data.find((x) => x.id === id)?.name.split(' ')[0]).join(', ')
                    : t('jobs.unassigned')}
                </dd>
              </div>
            </dl>
            {emergency ? (
              <Badge tone="danger" className="mt-4">
                ⚡ {t('jobs.emergency')}
              </Badge>
            ) : null}
            {formError ? (
              <p role="alert" className="mt-4 rounded-md border border-danger/25 bg-danger/10 px-3 py-2.5 text-sm text-danger">
                {formError}
              </p>
            ) : null}
            <Button type="submit" size="lg" fullWidth className="mt-5" loading={create.isPending}>
              {t('jobForm.create')}
            </Button>
          </Card>
        </aside>
      </form>
      <ConflictDialog
        open={Boolean(booking.pending)}
        conflicts={booking.pending?.conflicts ?? []}
        onClose={booking.clear}
        busy={create.isPending}
        onForce={async () => {
          if (!booking.pending) return;
          try {
            finish(await booking.pending.retry());
          } catch (err) {
            booking.clear();
            setFormError(errorMessage(err, t('common.errorRetry')));
          }
        }}
      />
    </>
  );
}

function WhenLabel({ start, end }: { start: string; end: string }) {
  const f = useFormatters();
  return <>{f.window(start, end)}</>;
}
