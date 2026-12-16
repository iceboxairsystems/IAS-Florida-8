import { useId, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  CheckCheck,
  ClipboardList,
  Gauge,
  MessageSquarePlus,
  Plus,
  Save,
  TriangleAlert,
  Wrench,
} from 'lucide-react';
import {
  DEFAULT_READINGS,
  checklistItemLabel,
  type EquipmentDto,
  type FindingDto,
  type FindingResult,
  type JobDetailDto,
} from '@ias/shared';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Input,
  PageHeader,
  SegmentedControl,
  Skeleton,
  StatusPill,
  Switch,
  Textarea,
  cn,
  useI18n,
  useIsDesktop,
  useToast,
} from '@ias/ui';
import { errorMessage, isNotFound } from '../../../lib/errors';
import { haptic } from '../../../lib/haptics';
import { useJob, useSaveFinding } from '../api';
import { DraftStatus } from '../components/DraftStatus';
import { latestFindings } from '../components/EquipmentTab';
import { draftKey, useDraft } from '../drafts';
import { useFieldT } from '../i18n';
import {
  checkedCount,
  inspectionFromFinding,
  inspectionPayload,
  isInspectionEmpty,
  itemOrder,
  markRestOk,
  overallResult,
  type InspectionForm,
} from '../inspection';
import { isFieldEditable } from '../jobState';
import { STICKY_BAR_CLASS, useStickyBarSpace } from '../stickyBar';
import { usePageTitle } from '../../../lib/title';

const RESULT_STYLE: Record<FindingResult, { on: string; icon: typeof Check }> = {
  ok: {
    on: 'border-success bg-success/15 text-success shadow-[0_0_0_1px_var(--ias-success)]',
    icon: Check,
  },
  attention: {
    on: 'border-warning bg-warning/15 text-warning shadow-[0_0_0_1px_var(--ias-warning)]',
    icon: TriangleAlert,
  },
  repair: {
    on: 'border-danger bg-danger/15 text-danger shadow-[0_0_0_1px_var(--ias-danger)]',
    icon: Wrench,
  },
};

const RESULTS: FindingResult[] = ['ok', 'attention', 'repair'];

/**
 * Inspection of one piece of equipment (the unit checklist + readings) or of the visit's general
 * findings (ducts, drains, thermostat… with their own short checklist): ok / attention / repair
 * per item, a note, and the overall result.
 */
export function InspectionPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const equipmentId = params.get('equipment');
  const t = useFieldT();
  const job = useJob(id);

  if (job.isPending) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-4">
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }
  if (job.isError)
    return (
      <ErrorState
        title={isNotFound(job.error) ? t('field.job.notFound') : undefined}
        description={isNotFound(job.error) ? t('field.job.notFoundHint') : undefined}
        onRetry={isNotFound(job.error) ? undefined : () => void job.refetch()}
        retrying={job.isFetching}
      />
    );

  const unit = equipmentId ? job.data.equipment.find((e) => e.id === equipmentId) : undefined;
  if (equipmentId && !unit) return <ErrorState title={t('field.inspection.notFound')} />;
  const finding = latestFindings(job.data.findings).get(equipmentId ?? 'general');
  return (
    <InspectionEditor
      key={`${id}-${equipmentId ?? 'general'}`}
      job={job.data}
      unit={unit ?? null}
      finding={finding}
    />
  );
}

function InspectionEditor({
  job,
  unit,
  finding,
}: {
  job: JobDetailDto;
  unit: EquipmentDto | null;
  finding: FindingDto | undefined;
}) {
  const t = useFieldT();
  const { language } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const save = useSaveFinding(job.id);
  const draft = useDraft<InspectionForm>(
    draftKey('finding', job.id, unit?.id ?? 'general'),
    () => inspectionFromFinding(finding, unit ? 'unit' : 'general'),
    { isEmpty: isInspectionEmpty },
  );
  const form = draft.value;
  const setForm = draft.setValue;
  const [openNotes, setOpenNotes] = useState<Record<string, boolean>>({});
  const [newItem, setNewItem] = useState('');
  // Custom items are free text ("Thermostat batteries"): ids come from the position, never the text.
  const baseId = useId();
  const itemDomId = (index: number) => `${baseId}-item-${index}`;
  const editable = isFieldEditable(job);
  const desktop = useIsDesktop();
  useStickyBarSpace(editable && !desktop);
  const items = itemOrder(form);
  const checked = checkedCount(form);
  const overall = overallResult(form);
  const title = unit
    ? unit.name || t(`equipment.type.${unit.type}`)
    : t('field.findings.generalTitle');
  const back = `/field/jobs/${job.id}?tab=equipment`;
  usePageTitle(`${t('field.inspection.eyebrow')} · ${title}`);

  const setResult = (key: string, result: FindingResult) =>
    setForm((f) => {
      const current = f.checklist[key];
      const next = current?.result === result ? undefined : result;
      return { ...f, checklist: { ...f.checklist, [key]: { ...current, result: next } } };
    });
  const setNote = (key: string, note: string) =>
    setForm((f) => ({ ...f, checklist: { ...f.checklist, [key]: { ...f.checklist[key], note } } }));

  const addItem = () => {
    const item = newItem.trim().slice(0, 100);
    if (!item || items.includes(item)) return;
    setForm((f) => ({ ...f, extraItems: [...f.extraItems, item] }));
    setNewItem('');
  };

  const submit = () => {
    const input = inspectionPayload(form, unit?.id ?? null);
    const onSuccess = () => {
      draft.clear();
      haptic('success');
      toast.success(t('field.inspection.saved'), title);
      navigate(back);
    };
    const onError = (e: Error) => {
      haptic('warning');
      toast.error(t('field.inspection.saveFailed'), errorMessage(e, t('field.error.generic')));
    };
    if (finding) {
      const { equipmentId: _ignored, ...update } = input;
      void _ignored;
      save.mutate({ findingId: finding.id, input: update }, { onSuccess, onError });
    } else save.mutate({ input }, { onSuccess, onError });
  };

  const label = (key: string) => checklistItemLabel(key, language);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <PageHeader
        back={{ href: back, label: job.displayNumber }}
        eyebrow={`${t('field.inspection.eyebrow')} · ${job.customer.displayName}`}
        title={title}
        subtitle={
          unit
            ? [unit.brand, unit.model, unit.location].filter(Boolean).join(' · ') || undefined
            : t('field.findings.generalHint')
        }
        meta={
          checked === 0 && form.overall === 'auto' ? (
            <Badge>{t('field.inspection.notChecked')}</Badge>
          ) : (
            <StatusPill kind="finding" status={overall} />
          )
        }
      />

      {draft.restored ? (
        <p className="-mt-2 rounded-lg border border-info/30 bg-info/10 px-3.5 py-2.5 text-sm text-fg">
          {t('field.draft.restoredLong')}
        </p>
      ) : null}

      <section aria-labelledby="checklist-title" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="checklist-title" className="flex items-center gap-2 font-display text-heading">
              <ClipboardList aria-hidden className="size-5 text-primary" />
              {t('field.inspection.checklist')}
            </h2>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted tabular-nums">
              {t('field.inspection.progress', { checked, total: items.length })}
              <DraftStatus draft={draft} />
            </p>
          </div>
          {editable && checked < items.length ? (
            <Button
              variant="secondary"
              onClick={() => setForm(markRestOk)}
              iconLeft={<CheckCheck aria-hidden />}
            >
              {t('field.inspection.restOk')}
            </Button>
          ) : null}
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
          <div
            className="h-full rounded-full bg-[linear-gradient(90deg,var(--ias-primary),var(--ias-accent))] transition-[width] duration-500 ease-out-expo"
            style={{ width: `${items.length ? (checked / items.length) * 100 : 0}%` }}
          />
        </div>

        <ul className="flex flex-col gap-2.5">
          {items.map((key, index) => {
            const entry = form.checklist[key];
            const result = entry?.result;
            const showNote =
              Boolean(entry?.note) ||
              openNotes[key] ||
              result === 'attention' ||
              result === 'repair';
            return (
              <li
                key={key}
                className={cn(
                  'rounded-xl border bg-surface-1 p-3 shadow-card transition-colors sm:p-4',
                  result === 'repair'
                    ? 'border-danger/45'
                    : result === 'attention'
                      ? 'border-warning/45'
                      : 'border-border',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span id={itemDomId(index)} className="min-w-0 text-[0.9375rem] font-bold text-fg">
                    {label(key)}
                  </span>
                  {editable && !showNote ? (
                    <button
                      type="button"
                      onClick={() => setOpenNotes((o) => ({ ...o, [key]: true }))}
                      className="-my-1 -mr-1 grid size-10 shrink-0 place-items-center rounded-full text-subtle hover:bg-fg/7 hover:text-fg"
                      aria-label={t('field.inspection.addNote', { item: label(key) })}
                    >
                      <MessageSquarePlus aria-hidden className="size-5" />
                    </button>
                  ) : null}
                </div>
                <div
                  role="radiogroup"
                  aria-labelledby={itemDomId(index)}
                  className="mt-2.5 grid grid-cols-3 gap-2"
                >
                  {RESULTS.map((value) => {
                    const on = result === value;
                    const Icon = RESULT_STYLE[value].icon;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        disabled={!editable}
                        onClick={() => setResult(key, value)}
                        className={cn(
                          'flex h-12 min-w-0 items-center justify-center gap-1 rounded-lg border px-1 text-[0.8125rem] font-bold transition-[background-color,border-color,color,box-shadow] duration-150 active:scale-[0.97] disabled:opacity-60 sm:gap-1.5 sm:px-1.5 sm:text-sm',
                          on
                            ? RESULT_STYLE[value].on
                            : 'border-border-strong/55 bg-surface-1 text-muted hover:border-border-strong hover:text-fg',
                        )}
                      >
                        <Icon
                          aria-hidden
                          className="size-4.5 shrink-0"
                          strokeWidth={on ? 2.6 : 2}
                        />
                        <span className="truncate">{t(`field.result.${value}`)}</span>
                      </button>
                    );
                  })}
                </div>
                <AnimatePresence initial={false}>
                  {showNote ? (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      className="overflow-hidden"
                    >
                      <Input
                        wrapperClassName="mt-2.5"
                        label={t('field.inspection.note')}
                        hideLabel
                        placeholder={t('field.inspection.notePlaceholder')}
                        value={entry?.note ?? ''}
                        onChange={(e) => setNote(key, e.target.value)}
                        maxLength={1000}
                        disabled={!editable}
                      />
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </li>
            );
          })}
        </ul>

        {editable ? (
          <div className="flex gap-2">
            <Input
              label={t('field.inspection.addItem')}
              hideLabel
              placeholder={t('field.inspection.addItemPlaceholder')}
              value={newItem}
              onChange={(e) => setNewItem(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addItem();
                }
              }}
              wrapperClassName="flex-1"
              maxLength={100}
            />
            <Button
              variant="outline"
              onClick={addItem}
              disabled={!newItem.trim()}
              iconLeft={<Plus aria-hidden />}
              className="h-12"
            >
              {t('field.common.add')}
            </Button>
          </div>
        ) : null}
      </section>

      {unit ? (
        <Card padding="md">
          <h2 className="flex items-center gap-2 font-display text-heading">
            <Gauge aria-hidden className="size-5 text-primary" />
            {t('field.inspection.readings')}
          </h2>
          <p className="text-sm text-muted">{t('field.inspection.readingsHint')}</p>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {DEFAULT_READINGS.map((reading) => (
              <Input
                key={reading.key}
                label={reading.label[language]}
                inputMode="decimal"
                value={form.readings[reading.key] ?? ''}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    readings: { ...f.readings, [reading.key]: e.target.value },
                  }))
                }
                trailing={<span className="text-sm text-subtle">{reading.unit}</span>}
                disabled={!editable}
                maxLength={20}
              />
            ))}
          </div>
        </Card>
      ) : null}

      <Card padding="md" className="flex flex-col gap-4">
        <div>
          <h2 className="font-display text-heading">{t('field.inspection.overall')}</h2>
          <p className="text-sm text-muted">
            {form.overall === 'auto'
              ? t('field.inspection.overallAuto')
              : t('field.inspection.overallManual')}
          </p>
        </div>
        <SegmentedControl
          aria-label={t('field.inspection.overall')}
          fullWidth
          value={form.overall}
          onChange={(overallValue) => setForm((f) => ({ ...f, overall: overallValue }))}
          options={[
            { value: 'auto', label: t('field.inspection.auto') },
            { value: 'ok', label: t('field.result.ok') },
            { value: 'attention', label: t('field.result.attention') },
            { value: 'repair', label: t('field.result.repair') },
          ]}
        />
        <Textarea
          label={t('field.inspection.notes')}
          hint={t('field.inspection.notesHint')}
          value={form.notes}
          onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
          rows={3}
          autoGrow
          maxLength={5000}
          disabled={!editable}
        />
        <Switch
          label={t('field.inspection.visible')}
          description={t('field.inspection.visibleHint')}
          checked={form.visibleToCustomer}
          onCheckedChange={(visibleToCustomer) => setForm((f) => ({ ...f, visibleToCustomer }))}
          disabled={!editable}
        />
      </Card>

      {editable ? (
        <div className={STICKY_BAR_CLASS}>
          <div className="glass-strong flex items-center gap-3 rounded-pill border border-border p-1.5 shadow-pop sm:pl-5">
            <span className="hidden min-w-0 flex-1 text-sm text-muted sm:block">
              {t('field.inspection.progress', { checked, total: items.length })}
            </span>
            <Button
              size="lg"
              onClick={submit}
              loading={save.isPending}
              iconLeft={<Save aria-hidden />}
              className="h-14 flex-1 sm:flex-none"
            >
              {t('field.inspection.save')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
