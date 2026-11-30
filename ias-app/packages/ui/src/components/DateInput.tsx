import { forwardRef, useId, useMemo, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { CalendarDays, Clock } from 'lucide-react';
import { cn } from '../lib/cn';
import { addDays, clockToMinutes, minutesToClock, zonedParts } from '../lib/datetime';
import { useT } from '../providers/I18nProvider';
import { useFormatters } from '../providers/useFormatters';
import { controlClasses, controlSizes, Field, useFieldIds, type ControlSize } from './Field';

/* ─────────────────────────── DateInput ─────────────────────────── */

export interface DateInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size' | 'value' | 'defaultValue' | 'onChange'> {
  label?: ReactNode;
  hideLabel?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  /** "YYYY-MM-DD" */
  value?: string;
  onChange?: (value: string) => void;
  size?: ControlSize;
  /** Show "Today" / "Tomorrow" quick picks (business time zone). */
  shortcuts?: boolean;
  wrapperClassName?: string;
}

/** Native date input (OS date picker on phones) with optional quick picks. */
export const DateInput = forwardRef<HTMLInputElement, DateInputProps>(function DateInput(
  { label, hideLabel, hint, error, value, onChange, size = 'md', shortcuts, wrapperClassName, id, className, required, ...props },
  ref,
) {
  const t = useT();
  const ids = useFieldIds(id, hint, error);
  const today = useMemo(() => zonedParts(new Date()).date, []);
  const quick = shortcuts
    ? [
        { label: t('date.today'), value: today },
        { label: t('date.tomorrow'), value: addDays(today, 1) },
      ]
    : [];

  return (
    <Field label={label} hideLabel={hideLabel} hint={hint} error={error} required={required} ids={ids} className={wrapperClassName}>
      <div className="relative flex items-center">
        <CalendarDays aria-hidden className="pointer-events-none absolute left-3.5 size-[1.15rem] text-subtle" />
        <input
          ref={ref}
          id={ids.inputId}
          type="date"
          value={value ?? ''}
          required={required}
          onChange={(e) => onChange?.(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={ids.describedBy}
          className={cn(controlClasses, controlSizes[size], 'pl-10.5 tabular-nums', className)}
          {...props}
        />
      </div>
      {quick.length ? (
        <div className="flex flex-wrap gap-2">
          {quick.map((q) => (
            <button
              key={q.value}
              type="button"
              aria-pressed={value === q.value}
              onClick={() => onChange?.(q.value)}
              className={cn(
                'h-9 rounded-pill border px-3.5 text-caption font-semibold transition-colors pointer-coarse:h-10',
                value === q.value
                  ? 'border-primary bg-primary text-primary-fg'
                  : 'border-border bg-surface-2 text-muted hover:text-fg',
              )}
            >
              {q.label}
            </button>
          ))}
        </div>
      ) : null}
    </Field>
  );
});

/* ─────────────────────────── TimeWindowPicker ─────────────────────────── */

/** Arrival window in business-local wall-clock time, "HH:MM" 24h. */
export interface TimeWindow {
  start: string;
  end: string;
}

export const DEFAULT_ARRIVAL_WINDOWS: TimeWindow[] = [
  { start: '08:00', end: '10:00' },
  { start: '10:00', end: '12:00' },
  { start: '12:00', end: '14:00' },
  { start: '14:00', end: '16:00' },
  { start: '16:00', end: '18:00' },
];

export interface TimeWindowPickerProps {
  value: TimeWindow | null;
  onChange: (value: TimeWindow) => void;
  /** Preset windows. Default 8–10, 10–12, 12–2, 2–4, 4–6. */
  windows?: TimeWindow[];
  /** Allow a custom start/end. Default true. */
  allowCustom?: boolean;
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** Earliest/latest selectable time for custom windows. Default 07:00–22:00. */
  min?: string;
  max?: string;
  /** Step for custom times, minutes. Default 30. */
  step?: number;
  className?: string;
}

function sameWindow(a: TimeWindow | null, b: TimeWindow) {
  return !!a && a.start === b.start && a.end === b.end;
}

/** Pick an arrival window: preset chips ("8–10 AM") plus a custom range. */
export function TimeWindowPicker({
  value,
  onChange,
  windows = DEFAULT_ARRIVAL_WINDOWS,
  allowCustom = true,
  label,
  hint,
  error,
  min = '07:00',
  max = '22:00',
  step = 30,
  className,
}: TimeWindowPickerProps) {
  const t = useT();
  const f = useFormatters();
  const auto = useId();
  const isPreset = value ? windows.some((w) => sameWindow(value, w)) : false;
  const [customOpen, setCustomOpen] = useState(Boolean(value) && !isPreset);
  const showCustom = allowCustom && (customOpen || (Boolean(value) && !isPreset));

  const times = useMemo(() => {
    const from = clockToMinutes(min) ?? 420;
    const to = clockToMinutes(max) ?? 1320;
    const list: string[] = [];
    for (let m = from; m <= to; m += step) list.push(minutesToClock(m));
    return list;
  }, [min, max, step]);

  const label_ = (w: TimeWindow) => f.clockRange(clockToMinutes(w.start) ?? 0, clockToMinutes(w.end) ?? 0);
  const startMin = value ? clockToMinutes(value.start) : null;
  const endMin = value ? clockToMinutes(value.end) : null;
  const invalid = startMin != null && endMin != null && endMin <= startMin;

  const chip = (selected: boolean) =>
    cn(
      'inline-flex h-11 items-center justify-center rounded-md border px-3 text-sm font-semibold tabular-nums transition-[background-color,border-color,color,box-shadow] duration-150',
      'has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-[length:var(--ias-focus-width)] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus',
      selected
        ? 'border-primary bg-primary text-primary-fg shadow-glow-ice'
        : 'border-border bg-surface-1 text-fg hover:border-primary/60 cursor-pointer',
    );

  return (
    <fieldset className={cn('min-w-0', className)}>
      <legend className="mb-2 flex items-center gap-2 text-sm font-semibold text-fg">
        <Clock aria-hidden className="size-4 text-subtle" />
        {label ?? t('window.label')}
      </legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {windows.map((w) => {
          const selected = !showCustom && sameWindow(value, w);
          return (
            <label key={`${w.start}-${w.end}`} className={chip(selected)}>
              <input
                type="radio"
                name={`tw${auto}`}
                className="visually-hidden"
                checked={selected}
                onChange={() => {
                  setCustomOpen(false);
                  onChange(w);
                }}
              />
              {label_(w)}
            </label>
          );
        })}
        {allowCustom ? (
          <label className={chip(showCustom)}>
            <input
              type="radio"
              name={`tw${auto}`}
              className="visually-hidden"
              checked={showCustom}
              onChange={() => {
                setCustomOpen(true);
                if (!value) onChange({ start: '08:00', end: '10:00' });
              }}
            />
            {t('window.custom')}
          </label>
        ) : null}
      </div>
      {showCustom ? (
        <div className="mt-3 grid grid-cols-2 gap-3">
          {(['start', 'end'] as const).map((edge) => (
            <label key={edge} className="flex flex-col gap-1.5">
              <span className="text-caption font-semibold text-muted">{t(edge === 'start' ? 'window.from' : 'window.to')}</span>
              <select
                className={cn(controlClasses, controlSizes.md, 'appearance-none tabular-nums')}
                value={value?.[edge] ?? ''}
                aria-invalid={invalid || undefined}
                onChange={(e) => onChange({ start: value?.start ?? '08:00', end: value?.end ?? '10:00', [edge]: e.target.value })}
              >
                {times.map((time) => (
                  <option key={time} value={time}>
                    {f.clock(clockToMinutes(time) ?? 0)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      ) : null}
      {invalid || error ? (
        <p role="alert" className="mt-2 text-caption font-medium text-danger">
          {invalid ? t('window.invalid') : error}
        </p>
      ) : null}
      {hint ? <p className="mt-2 text-caption text-subtle">{hint}</p> : null}
    </fieldset>
  );
}
