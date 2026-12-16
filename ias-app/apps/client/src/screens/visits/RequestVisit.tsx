import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Check, FileText, Hammer, MapPin, Package, Siren, Sparkles, Wrench } from 'lucide-react';
import { SERVICE_REQUEST_KINDS, type ServiceRequestKind } from '@ias/shared';
import { Button, Card, EmptyState, Input, RadioCards, Select, Skeleton, Textarea, addressToString, buttonClasses, cn, useT } from '@ias/ui';
import { useProperties } from '../../api/portal';
import { useCreateRequest } from '../../api/visits';
import { EmergencyPanel } from '../../components/Emergency';
import { DrawnCheck } from '../../components/motion/DrawnCheck';
import { FadeUp } from '../../components/motion/Reveal';
import { Page } from '../../components/Page';
import { haptic } from '../../lib/haptics';
import { LoadError, useErrorMessage } from '../../components/QueryState';
import { ApiError } from '../../lib/api';
import { useBackOr } from '../../lib/navigation';
import { PREFERRED_TIMES_NOTE_MAX, PREFERRED_TIME_SLOTS, encodePreferredTimes, type PreferredTimeSlot } from '../../lib/preferredTimes';
import { useAppT, type AppKey } from '../../i18n';
import { askAfterVisitRequest } from '../../push/push';

const KIND_ORDER: ServiceRequestKind[] = ['repair', 'maintenance', 'emergency', 'installation', 'estimate', 'other'];
const KIND_ICON: Record<ServiceRequestKind, typeof Wrench> = {
  repair: Wrench,
  maintenance: Sparkles,
  installation: Package,
  emergency: Siren,
  estimate: FileText,
  other: Hammer,
};
function isKind(value: string | null): value is ServiceRequestKind {
  return Boolean(value) && (SERVICE_REQUEST_KINDS as readonly string[]).includes(value!);
}

export function RequestVisitScreen() {
  const t = useAppT();
  const ui = useT();
  // "Cancel" opened from a text or a shortcut has nowhere to go back to: Visits then.
  const back = useBackOr('/visits');
  const [params] = useSearchParams();
  const properties = useProperties();
  const create = useCreateRequest();
  const errorMessage = useErrorMessage();
  const descriptionRef = useRef<HTMLTextAreaElement>(null);

  const [kind, setKind] = useState<ServiceRequestKind>(isKind(params.get('kind')) ? (params.get('kind') as ServiceRequestKind) : 'repair');
  const [propertyId, setPropertyId] = useState<string | null>(params.get('property'));
  const [equipmentId, setEquipmentId] = useState<string>(params.get('equipment') ?? '');
  const [description, setDescription] = useState('');
  const [times, setTimes] = useState<PreferredTimeSlot[]>([]);
  const [timeNote, setTimeNote] = useState('');
  const [errors, setErrors] = useState<{ description?: string; form?: string }>({});
  const [sent, setSent] = useState(false);

  // Default to the only (or first) property.
  useEffect(() => {
    if (!properties.data?.length) return;
    if (!propertyId || !properties.data.some((p) => p.id === propertyId)) setPropertyId(properties.data[0]!.id);
  }, [properties.data, propertyId]);

  const property = properties.data?.find((p) => p.id === propertyId) ?? null;
  const equipment = useMemo(() => property?.equipment.filter((e) => e.status === 'active') ?? [], [property]);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!property) return;
    if (!description.trim()) {
      setErrors({ description: t('request.descriptionError') });
      descriptionRef.current?.focus();
      return;
    }
    try {
      await create.mutateAsync({
        kind,
        propertyId: property.id,
        equipmentId: equipmentId && equipment.some((e) => e.id === equipmentId) ? equipmentId : null,
        description: description.trim(),
        // Stable keys plus the note, so the office and the customer each read them in their own language.
        preferredTimeSlots: times.length ? PREFERRED_TIME_SLOTS.filter((slot) => times.includes(slot)) : undefined,
        preferredTimesNote: timeNote.trim() || undefined,
        preferredTimes: encodePreferredTimes(times, timeNote) ?? undefined,
      });
      setSent(true);
      haptic('success');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      // Native app: a good moment to offer notifications ("we'll tell you when it's scheduled").
      void askAfterVisitRequest();
    } catch (error) {
      setErrors({
        form: error instanceof ApiError && error.fields?.description ? undefined : errorMessage(error),
        description: error instanceof ApiError ? error.fields?.description?.[0] : undefined,
      });
    }
  };

  if (sent) {
    return (
      <Page title={t('request.title')} backTo="/" backLabel={t('nav.home')} width="narrow">
        <Card variant="glass" padding="lg" className="surface-lift aura-mint text-center">
          <DrawnCheck size={84} className="mx-auto mb-4 text-success" />
          {/* A live region around the heading (role="status" on the <h2> itself would hide it from heading navigation). */}
          <div role="status">
            <h2 className="font-display text-title font-normal text-fg">{t('request.sent.title')}</h2>
            <p className="mx-auto mt-2 max-w-md text-[0.9375rem] text-muted">{t('request.sent.body')}</p>
            {kind === 'emergency' ? <p className="mx-auto mt-3 max-w-md text-sm font-semibold text-danger">{t('request.sent.emergency')}</p> : null}
          </div>
          <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
            <Link to="/visits?tab=requests" className={buttonClasses({})}>
              {t('request.sent.view')}
            </Link>
            <Link to="/" className={buttonClasses({ variant: 'outline' })}>
              {t('request.sent.home')}
            </Link>
          </div>
        </Card>
      </Page>
    );
  }

  return (
    <Page title={t('request.title')} subtitle={t('request.subtitle')} backTo="/visits" backLabel={t('nav.visits')} width="narrow">
      <FadeUp as="div">
      <form className="flex flex-col gap-8" onSubmit={onSubmit} noValidate>
        <RadioCards<ServiceRequestKind>
          legend={t('request.kind')}
          columns={2}
          value={kind}
          onChange={setKind}
          options={KIND_ORDER.map((value) => ({
            value,
            title: t(`request.kind.${value}`),
            description: t(`request.kind.${value}Body` as AppKey),
            icon: KIND_ICON[value],
          }))}
        />

        {kind === 'emergency' ? (
          <div className="flex flex-col gap-3">
            <EmergencyPanel />
            <p className="text-sm text-muted">{t('request.emergency.orWrite')}</p>
          </div>
        ) : null}

        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-3 text-sm font-semibold text-fg">{t('request.property')}</legend>
          {properties.isPending ? (
            <Skeleton className="h-16 w-full rounded-xl" />
          ) : properties.isError ? (
            <LoadError error={properties.error} onRetry={() => void properties.refetch()} />
          ) : properties.data.length === 0 ? (
            <Card variant="outline">
              <EmptyState
                size="sm"
                icon={MapPin}
                title={t('request.noProperties')}
                action={
                  <Link to="/my-home/new?return=/request" className={buttonClasses({})}>
                    {t('request.addAddress')}
                  </Link>
                }
              />
            </Card>
          ) : properties.data.length === 1 ? (
            <div className="flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/6 p-4">
              <MapPin aria-hidden className="size-5 shrink-0 text-primary" />
              <div className="min-w-0">
                <p className="font-semibold text-fg">{properties.data[0]!.label || properties.data[0]!.line1}</p>
                <p className="truncate text-sm text-muted">{addressToString(properties.data[0]!)}</p>
              </div>
            </div>
          ) : (
            <RadioCards
              legend={t('request.property')}
              hideLegend
              columns={1}
              value={propertyId}
              onChange={(id) => {
                setPropertyId(id);
                setEquipmentId('');
              }}
              options={properties.data.map((p) => ({ value: p.id, title: p.label || p.line1, description: addressToString(p), icon: MapPin }))}
            />
          )}
        </fieldset>

        {equipment.length ? (
          <Select
            label={t('request.equipment')}
            value={equipmentId}
            onChange={(e) => setEquipmentId(e.target.value)}
            optional
            options={[
              { value: '', label: t('request.equipment.notSure') },
              ...equipment.map((unit) => ({
                value: unit.id,
                label: [unit.name ?? ui(`equipment.type.${unit.type}`), unit.brand, unit.location].filter(Boolean).join(' · '),
              })),
            ]}
          />
        ) : null}

        <Textarea
          ref={descriptionRef}
          label={t('request.description')}
          hint={t('request.descriptionHint')}
          value={description}
          onChange={(e) => {
            setDescription(e.target.value);
            setErrors({});
          }}
          error={errors.description}
          rows={4}
          autoGrow
          maxLength={2000}
        />

        <fieldset className="flex flex-col gap-3">
          <legend className="text-sm font-semibold text-fg">{t('request.times')}</legend>
          <p className="-mt-1 text-caption text-muted">{t('request.timesHint')}</p>
          <div className="flex flex-wrap gap-2">
            {PREFERRED_TIME_SLOTS.map((choice) => {
              const on = times.includes(choice);
              return (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setTimes((list) => (on ? list.filter((c) => c !== choice) : [...list, choice]))}
                  className={cn(
                    'inline-flex min-h-11 items-center gap-1.5 rounded-pill border px-4 text-sm font-semibold transition-colors',
                    on ? 'border-primary bg-primary/12 text-primary' : 'border-border-strong text-muted hover:text-fg',
                  )}
                >
                  {on ? <Check aria-hidden className="size-4" strokeWidth={3} /> : null}
                  {t(`request.time.${choice}`)}
                </button>
              );
            })}
          </div>
          <Input
            label={t('request.timesNote')}
            placeholder={t('request.timesNotePlaceholder')}
            value={timeNote}
            onChange={(e) => setTimeNote(e.target.value)}
            maxLength={PREFERRED_TIMES_NOTE_MAX}
            optional
          />
        </fieldset>

        {errors.form ? (
          <p role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
            {errors.form}
          </p>
        ) : null}

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button variant="ghost" size="lg" onClick={back}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" size="lg" loading={create.isPending} disabled={!property}>
            {create.isPending ? t('request.submitting') : t('request.submit')}
          </Button>
        </div>
      </form>
      </FadeUp>
    </Page>
  );
}
