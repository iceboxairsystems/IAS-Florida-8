import { useEffect, useId, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarOff, Clock, Percent, Plus, Receipt, Snowflake, X, Zap } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  DateInput,
  ErrorState,
  Input,
  PageHeader,
  Skeleton,
  Switch,
  useFormatters,
  useToast,
} from '@ias/ui';
import { DEFAULT_SETTINGS, businessSettingsSchema, type BusinessSettings, type BusinessSettingsDto, type DayHours, type WeeklyHours } from '@ias/shared';
import { useSettings } from '../../api/schedule';
import { api } from '../../lib/api';
import { errorMessage, zodFieldErrors, type FieldErrors } from '../../lib/errors';
import { bpsToPercentText, centsToInput, parseCentsInput, percentTextToBps } from '../../lib/money';
import { usePageTitle } from '../../lib/title';
import { useAppT } from '../../i18n';
import { SettingsNav } from './SettingsNav';

/** Editable copy of the settings: money and percents as text so typing is natural. */
interface Draft {
  settings: BusinessSettings;
  diagnosticFee: string;
  afterHoursFee: string;
  commercialDiagnosticFee: string;
  commercialEmergencyDiagnosticFee: string;
  deepFreezeMonthly: string;
  taxRate: string;
  memberDiscount: string;
}

function toDraft(s: BusinessSettings): Draft {
  return {
    settings: structuredClone(s),
    diagnosticFee: centsToInput(s.diagnosticFeeCents),
    afterHoursFee: centsToInput(s.afterHoursFeeCents),
    commercialDiagnosticFee: centsToInput(s.commercialDiagnosticFeeCents),
    commercialEmergencyDiagnosticFee: centsToInput(s.commercialEmergencyDiagnosticFeeCents),
    deepFreezeMonthly: centsToInput(s.deepFreezeMonthlyCents),
    taxRate: bpsToPercentText(s.salesTaxRateBps),
    memberDiscount: bpsToPercentText(s.memberRepairDiscountBps),
  };
}

/** Draft → settings object for the API (null when a money/percent field can't be read). */
export function draftToSettings(d: Draft): BusinessSettings | null {
  const diagnostic = parseCentsInput(d.diagnosticFee);
  const afterHours = parseCentsInput(d.afterHoursFee);
  const commercial = parseCentsInput(d.commercialDiagnosticFee);
  const commercialEmergency = parseCentsInput(d.commercialEmergencyDiagnosticFee);
  const deepFreeze = parseCentsInput(d.deepFreezeMonthly);
  const tax = percentTextToBps(d.taxRate);
  const discount = percentTextToBps(d.memberDiscount);
  if (diagnostic == null || afterHours == null || commercial == null || commercialEmergency == null || deepFreeze == null || tax == null || discount == null) return null;
  return {
    ...d.settings,
    diagnosticFeeCents: diagnostic,
    afterHoursFeeCents: afterHours,
    commercialDiagnosticFeeCents: commercial,
    commercialEmergencyDiagnosticFeeCents: commercialEmergency,
    deepFreezeMonthlyCents: deepFreeze,
    salesTaxRateBps: tax,
    memberRepairDiscountBps: discount,
  };
}

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export function SettingsPage() {
  const t = useAppT();
  const f = useFormatters();
  const toast = useToast();
  const qc = useQueryClient();
  usePageTitle(t('nav.settings'));
  const commercialHintId = useId();
  const settings = useSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [holiday, setHoliday] = useState('');

  useEffect(() => {
    if (settings.data && !draft) setDraft(toDraft(settings.data.settings));
  }, [settings.data, draft]);

  const save = useMutation({
    mutationFn: (body: BusinessSettings) => api.put<BusinessSettingsDto>('/team/settings', body),
    onSuccess: (data) => {
      qc.setQueryData(['settings'], data);
      setDraft(toDraft(data.settings));
    },
  });

  const dirty = useMemo(() => {
    if (!draft || !settings.data) return false;
    const next = draftToSettings(draft);
    return !next || JSON.stringify(next) !== JSON.stringify(settings.data.settings);
  }, [draft, settings.data]);

  if (settings.isError && !settings.data)
    return (
      <>
        <PageHeader title={t('nav.settings')}>
          <SettingsNav />
        </PageHeader>
        <ErrorState onRetry={() => void settings.refetch()} />
      </>
    );
  if (!draft || !settings.data)
    return (
      <>
        <PageHeader title={t('nav.settings')} subtitle={t('settings.subtitle')}>
          <SettingsNav />
        </PageHeader>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-72 rounded-xl" />
          ))}
        </div>
      </>
    );

  const s = draft.settings;
  const setS = (patch: Partial<BusinessSettings>) => setDraft((d) => (d ? { ...d, settings: { ...d.settings, ...patch } } : d));
  const setText = (key: 'diagnosticFee' | 'afterHoursFee' | 'commercialDiagnosticFee' | 'commercialEmergencyDiagnosticFee' | 'deepFreezeMonthly' | 'taxRate' | 'memberDiscount', value: string) =>
    setDraft((d) => (d ? { ...d, [key]: value } : d));

  const submit = async () => {
    const next = draftToSettings(draft);
    if (!next) {
      setErrors({ _: t('settings.checkNumbers') });
      return;
    }
    const parsed = businessSettingsSchema.safeParse(next);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      toast.error(t('customers.fixErrors'));
      return;
    }
    setErrors({});
    try {
      await save.mutateAsync(parsed.data);
      toast.success(t('settings.saved'));
    } catch (err) {
      toast.error(errorMessage(err, t('common.errorRetry')));
    }
  };

  const moneyError = (v: string) => (parseCentsInput(v) == null ? t('invoices.amountInvalid') : undefined);
  const pctError = (v: string) => (percentTextToBps(v) == null ? t('settings.percentInvalid') : undefined);
  const weekdayFmt = new Intl.DateTimeFormat(f.locale, { weekday: 'long', timeZone: 'UTC' });
  /** 0 = Sunday … 6 = Saturday (29 Nov 2026 is a Sunday). */
  const weekdayName = (i: number) => weekdayFmt.format(new Date(Date.UTC(2026, 10, 29 + i, 12)));

  return (
    <>
      <PageHeader title={t('nav.settings')} subtitle={t('settings.subtitle')}>
        <SettingsNav />
      </PageHeader>
      {settings.data.updatedAt ? (
        <p className="-mt-2 mb-5 text-caption text-subtle">
          {settings.data.updatedBy ? t('settings.lastChange', { time: f.dateTime(settings.data.updatedAt), name: settings.data.updatedBy.name }) : t('settings.lastChangeAt', { time: f.dateTime(settings.data.updatedAt) })}
        </p>
      ) : null}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 pb-28 xl:grid-cols-2">
        <Card padding="lg">
          <CardHeader icon={<Receipt aria-hidden className="size-5 text-primary" />} title={t('settings.fees')} description={t('settings.feesHint')} />
          <div className="grid gap-5">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <Input label={t('settings.diagnosticFee')} hint={t('settings.diagnosticFeeHint')} inputMode="decimal" leading="$" value={draft.diagnosticFee} onChange={(e) => setText('diagnosticFee', e.target.value)} error={moneyError(draft.diagnosticFee) ?? errors.diagnosticFeeCents} />
              <Checkbox label={t('invoices.taxable')} checked={s.diagnosticFeeTaxable} onChange={(e) => setS({ diagnosticFeeTaxable: e.target.checked })} />
            </div>
            <div role="group" aria-label={t('settings.commercialFees')} aria-describedby={commercialHintId} className="grid gap-3">
              <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
                <Input label={t('settings.commercialDiagnosticFee')} inputMode="decimal" leading="$" value={draft.commercialDiagnosticFee} onChange={(e) => setText('commercialDiagnosticFee', e.target.value)} error={moneyError(draft.commercialDiagnosticFee) ?? errors.commercialDiagnosticFeeCents} />
                <Input label={t('settings.commercialEmergencyDiagnosticFee')} inputMode="decimal" leading="$" value={draft.commercialEmergencyDiagnosticFee} onChange={(e) => setText('commercialEmergencyDiagnosticFee', e.target.value)} error={moneyError(draft.commercialEmergencyDiagnosticFee) ?? errors.commercialEmergencyDiagnosticFeeCents} />
              </div>
              <p id={commercialHintId} className="text-caption text-subtle">
                {t('settings.commercialFeesHint')}
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <Input label={t('settings.afterHoursFee')} hint={t('settings.afterHoursFeeHint')} inputMode="decimal" leading="$" value={draft.afterHoursFee} onChange={(e) => setText('afterHoursFee', e.target.value)} error={moneyError(draft.afterHoursFee) ?? errors.afterHoursFeeCents} />
              <Checkbox label={t('invoices.taxable')} checked={s.afterHoursFeeTaxable} onChange={(e) => setS({ afterHoursFeeTaxable: e.target.checked })} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label={t('settings.taxRate')} hint={t('settings.taxRateHint')} inputMode="decimal" trailing={<Percent aria-hidden />} value={draft.taxRate} onChange={(e) => setText('taxRate', e.target.value)} error={pctError(draft.taxRate) ?? errors.salesTaxRateBps} />
              <Input label={t('settings.memberDiscount')} hint={t('settings.memberDiscountHint')} inputMode="decimal" trailing={<Percent aria-hidden />} value={draft.memberDiscount} onChange={(e) => setText('memberDiscount', e.target.value)} error={pctError(draft.memberDiscount) ?? errors.memberRepairDiscountBps} />
            </div>
            <Input
              label={t('settings.waiverDays')}
              hint={t('settings.waiverDaysHint')}
              type="number"
              min={0}
              max={365}
              value={String(s.memberAfterHoursWaiverAfterDays)}
              onChange={(e) => setS({ memberAfterHoursWaiverAfterDays: Number(e.target.value) })}
              error={errors.memberAfterHoursWaiverAfterDays}
            />
          </div>
        </Card>

        <Card padding="lg">
          <CardHeader icon={<Snowflake aria-hidden className="size-5 text-primary" />} title={t('settings.memberships')} description={t('settings.membershipsHint')} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label={t('settings.deepFreezePrice')} hint={t('settings.deepFreezePriceHint')} inputMode="decimal" leading="$" value={draft.deepFreezeMonthly} onChange={(e) => setText('deepFreezeMonthly', e.target.value)} error={moneyError(draft.deepFreezeMonthly) ?? errors.deepFreezeMonthlyCents} />
            <Input label={t('settings.deepFreezeVisits')} type="number" min={1} max={12} value={String(s.deepFreezeVisitsPerYear)} onChange={(e) => setS({ deepFreezeVisitsPerYear: Number(e.target.value) })} error={errors.deepFreezeVisitsPerYear} />
            <Input label={t('settings.glacierVisits')} hint={t('settings.glacierVisitsHint')} type="number" min={1} max={52} value={String(s.glacierVisitsPerYear)} onChange={(e) => setS({ glacierVisitsPerYear: Number(e.target.value) })} error={errors.glacierVisitsPerYear} />
            <Input label={t('settings.graceDays')} hint={t('settings.graceDaysHint')} type="number" min={0} max={60} value={String(s.membershipGraceDays)} onChange={(e) => setS({ membershipGraceDays: Number(e.target.value) })} error={errors.membershipGraceDays} />
          </div>
          <div className="mt-6 border-t border-border pt-5">
            <CardHeader title={t('settings.estimatesScheduling')} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label={t('settings.estimateValidity')} hint={t('settings.estimateValidityHint')} type="number" min={1} max={365} value={String(s.estimateValidityDays)} onChange={(e) => setS({ estimateValidityDays: Number(e.target.value) })} error={errors.estimateValidityDays} />
              <Input label={t('settings.arrivalWindow')} hint={t('settings.arrivalWindowHint')} type="number" min={30} max={720} step={15} value={String(s.defaultArrivalWindowMinutes)} onChange={(e) => setS({ defaultArrivalWindowMinutes: Number(e.target.value) })} error={errors.defaultArrivalWindowMinutes} />
            </div>
          </div>
        </Card>

        <Card padding="lg" className="xl:col-span-2">
          <CardHeader icon={<Clock aria-hidden className="size-5 text-primary" />} title={t('settings.hours')} description={t('settings.hoursHint')} />
          <div className="grid gap-8 lg:grid-cols-2">
            <HoursEditor
              title={t('settings.regularHours')}
              hint={t('settings.regularHoursHint')}
              value={s.regularHours}
              onChange={(regularHours) => setS({ regularHours })}
              weekdayName={weekdayName}
              errors={errors}
              prefix="regularHours"
            />
            <HoursEditor
              title={t('settings.officeHours')}
              hint={t('settings.officeHoursHint')}
              value={s.officeHours}
              onChange={(officeHours) => setS({ officeHours })}
              weekdayName={weekdayName}
              errors={errors}
              prefix="officeHours"
            />
          </div>
        </Card>

        <Card padding="lg">
          <CardHeader icon={<Zap aria-hidden className="size-5 text-highlight" />} title={t('settings.emergency')} description={t('settings.emergencyHint')} />
          <div className="grid grid-cols-2 gap-4">
            <Input label={t('common.from')} type="time" value={s.emergencyDispatchFrom} onChange={(e) => setS({ emergencyDispatchFrom: e.target.value })} error={errors.emergencyDispatchFrom} />
            <Input label={t('common.to')} type="time" value={s.emergencyDispatchUntil} onChange={(e) => setS({ emergencyDispatchUntil: e.target.value })} error={errors.emergencyDispatchUntil} />
          </div>
          <p className="mt-3 flex items-start gap-2 text-caption text-warning">
            <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            {t('settings.emergencyPending')}
          </p>
        </Card>

        <Card padding="lg">
          <CardHeader icon={<CalendarOff aria-hidden className="size-5 text-primary" />} title={t('settings.holidays')} description={t('settings.holidaysHint')} />
          <div className="flex items-end gap-2">
            <DateInput label={t('settings.addHoliday')} value={holiday} onChange={setHoliday} wrapperClassName="flex-1" />
            <Button
              variant="secondary"
              iconLeft={<Plus aria-hidden />}
              disabled={!holiday || s.holidays.includes(holiday)}
              onClick={() => {
                setS({ holidays: [...s.holidays, holiday].sort() });
                setHoliday('');
              }}
            >
              {t('common.add')}
            </Button>
          </div>
          {s.holidays.length ? (
            <ul className="mt-4 flex flex-wrap gap-2">
              {s.holidays.map((d) => (
                <li key={d}>
                  <span className="inline-flex h-9 items-center gap-1 rounded-pill border border-border bg-surface-2/60 pr-1 pl-3 text-sm">
                    {f.date(`${d}T17:00:00Z`, 'medium')}
                    <button
                      type="button"
                      aria-label={`${t('common.remove')} ${d}`}
                      onClick={() => setS({ holidays: s.holidays.filter((x) => x !== d) })}
                      className="grid size-7 place-items-center rounded-full text-subtle hover:bg-fg/8 hover:text-fg"
                    >
                      <X aria-hidden className="size-4" />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-muted">{t('settings.noHolidays')}</p>
          )}
          {errors.holidays ? <p className="mt-2 text-caption text-danger">{errors.holidays}</p> : null}
        </Card>
      </div>

      {/* Sticky save bar */}
      <div className="pointer-events-none fixed inset-x-0 bottom-[var(--ias-bottom-offset,0px)] z-20 px-4 pb-4 lg:pl-[calc(var(--ias-sidebar-current)+2rem)]">
        <div
          // On narrow phones the buttons wrap under the badge (a pill can't hold all three side by side at 360 px).
          className={`glass-strong pointer-events-auto mx-auto flex max-w-3xl flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-border px-4 py-2.5 shadow-pop transition-all duration-300 sm:rounded-pill ${
            dirty ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-6 opacity-0'
          }`}
          aria-hidden={!dirty}
        >
          <Badge tone="warning" dot>
            {t('settings.unsaved')}
          </Badge>
          <span className="hidden flex-1 text-sm text-muted sm:block">{t('settings.unsavedHint')}</span>
          <span className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setDraft(toDraft(settings.data!.settings))} tabIndex={dirty ? 0 : -1}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" loading={save.isPending} onClick={submit} tabIndex={dirty ? 0 : -1}>
              {t('common.saveChanges')}
            </Button>
          </span>
        </div>
      </div>
      <p className="text-caption text-subtle">
        {t('settings.timezone', { tz: s.timezone })} · {t('settings.defaults', { fee: f.money(DEFAULT_SETTINGS.diagnosticFeeCents) })}
      </p>
    </>
  );
}

function HoursEditor({
  title,
  hint,
  value,
  onChange,
  weekdayName,
  errors,
  prefix,
}: {
  title: string;
  hint: string;
  value: WeeklyHours;
  onChange: (value: WeeklyHours) => void;
  weekdayName: (day: number) => string | undefined;
  errors: FieldErrors;
  prefix: string;
}) {
  const t = useAppT();
  const setDay = (day: number, hours: DayHours | null) => {
    const next = [...value] as WeeklyHours;
    next[day] = hours;
    onChange(next);
  };
  return (
    <div className="@container">
      <h3 className="font-semibold">{title}</h3>
      <p className="mb-3 text-caption text-subtle">{hint}</p>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {WEEKDAY_ORDER.map((day) => {
          const hours = value[day];
          const error = errors[`${prefix}.${day}.close`] ?? errors[`${prefix}.${day}.open`];
          return (
            <li key={day} className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-3 px-3 py-2 @[36rem]:grid-cols-[7rem_auto_minmax(0,1fr)]">
              <span className="font-medium capitalize">{weekdayName(day)}</span>
              <Switch size="sm" label={hours ? t('settings.open') : t('settings.closed')} checked={Boolean(hours)} onCheckedChange={(on) => setDay(day, on ? { open: '08:00', close: '17:00' } : null)} />
              {hours ? (
                <div className="col-span-2 flex items-center gap-2 @[36rem]:col-span-1">
                  <Input label={t('common.from')} hideLabel type="time" size="sm" value={hours.open} onChange={(e) => setDay(day, { ...hours, open: e.target.value })} wrapperClassName="min-w-[8.25rem] flex-1" />
                  <span className="text-subtle">–</span>
                  <Input label={t('common.to')} hideLabel type="time" size="sm" value={hours.close} onChange={(e) => setDay(day, { ...hours, close: e.target.value })} wrapperClassName="min-w-[8.25rem] flex-1" />
                </div>
              ) : (
                <span className="col-span-2 text-sm text-subtle @[36rem]:col-span-1">{t('settings.closedAllDay')}</span>
              )}
              {error ? <span className="col-span-full text-caption text-danger">{error}</span> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
