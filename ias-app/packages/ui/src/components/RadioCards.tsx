import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { Check } from 'lucide-react';
import { cn } from '../lib/cn';
import { useControllableState } from '../lib/hooks';
import { renderIcon, type IconLike } from '../lib/icon';

/* ─────────────────────────── RadioCards ─────────────────────────── */

export interface RadioCardOption<V extends string = string> {
  value: V;
  title: ReactNode;
  description?: ReactNode;
  icon?: IconLike;
  /** Right side of the header, e.g. a price. */
  aside?: ReactNode;
  /** Small tag above the card, e.g. "Recommended". */
  badge?: ReactNode;
  /** Extra content under the description (feature list…). */
  children?: ReactNode;
  /** Glowing sunset border, like the website's featured plan. */
  featured?: boolean;
  disabled?: boolean;
}

export interface RadioCardsProps<V extends string = string> {
  /** Group label (visible). Use `aria-label` via `hideLegend` to hide it. */
  legend: ReactNode;
  hideLegend?: boolean;
  options: RadioCardOption<V>[];
  value?: V | null;
  defaultValue?: V | null;
  onChange?: (value: V) => void;
  name?: string;
  /** Grid columns at ≥ 640px. Default: one per option up to 3. */
  columns?: 1 | 2 | 3 | 4;
  className?: string;
  error?: ReactNode;
}

const columnClass = { 1: 'sm:grid-cols-1', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-2 xl:grid-cols-4' };

/**
 * Big selectable cards backed by native radio inputs (arrow keys work natively).
 * Use for good / better / best estimate options, plans, job types.
 */
export function RadioCards<V extends string = string>({
  legend,
  hideLegend,
  options,
  value,
  defaultValue = null,
  onChange,
  name,
  columns,
  className,
  error,
}: RadioCardsProps<V>) {
  const auto = useId();
  const groupName = name ?? `rc${auto}`;
  const [selected, setSelected] = useControllableState<V | null>(value, defaultValue, (v) => v && onChange?.(v));
  const cols = columns ?? (Math.min(options.length, 3) as 1 | 2 | 3);

  return (
    <fieldset className={cn('min-w-0', className)} aria-invalid={error ? true : undefined}>
      <legend className={cn('mb-3 text-sm font-semibold text-fg', hideLegend && 'visually-hidden')}>{legend}</legend>
      <div className={cn('grid grid-cols-1 gap-3', columnClass[cols])}>
        {options.map((option) => {
          const checked = selected === option.value;
          const inputId = `${groupName}-${option.value}`;
          return (
            <label
              key={option.value}
              htmlFor={inputId}
              className={cn(
                'group/rc relative flex min-h-14 flex-col rounded-xl border bg-surface-1 p-4 transition-[border-color,box-shadow,background-color,transform] duration-200 ease-out-expo',
                option.disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:-translate-y-0.5',
                checked
                  ? 'border-primary bg-primary/6 shadow-glow-ice'
                  : 'border-border hover:border-primary/50',
                option.featured && !checked && 'border-accent/45 shadow-[0_0_40px_-12px_rgb(251_146_60/0.45)]',
                'has-[:focus-visible]:outline-[length:var(--ias-focus-width)] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus has-[:focus-visible]:outline-solid',
              )}
            >
              <input
                id={inputId}
                type="radio"
                name={groupName}
                value={option.value}
                checked={checked}
                disabled={option.disabled}
                onChange={() => setSelected(option.value)}
                className="visually-hidden"
              />
              {option.badge ? (
                <span className="absolute -top-2.5 left-4 rounded-full bg-sunset px-2.5 py-0.5 text-[0.6875rem] font-bold tracking-wide text-on-sunset uppercase shadow-glow-sunset">
                  {option.badge}
                </span>
              ) : null}
              <span className="flex items-start gap-3">
                {option.icon ? (
                  <span
                    className={cn(
                      'grid size-10 shrink-0 place-items-center rounded-md transition-colors [&_svg]:size-5',
                      checked ? 'bg-primary text-primary-fg' : 'bg-surface-3 text-muted',
                    )}
                  >
                    {renderIcon(option.icon)}
                  </span>
                ) : null}
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-start justify-between gap-3">
                    <span className="text-[0.9375rem] leading-snug font-semibold text-fg">{option.title}</span>
                    {option.aside ? <span className="shrink-0 text-right">{option.aside}</span> : null}
                  </span>
                  {option.description ? (
                    <span className="text-caption leading-relaxed text-muted">{option.description}</span>
                  ) : null}
                </span>
                <span
                  aria-hidden
                  className={cn(
                    'mt-0.5 grid size-5.5 shrink-0 place-items-center rounded-full border-[1.5px] transition-all duration-200',
                    checked ? 'border-primary bg-primary text-primary-fg' : 'border-border-strong text-transparent',
                  )}
                >
                  <Check className="size-3.5" strokeWidth={3.2} />
                </span>
              </span>
              {option.children ? <span className="mt-3 block">{option.children}</span> : null}
            </label>
          );
        })}
      </div>
      {error ? <p className="mt-2 text-caption font-medium text-danger">{error}</p> : null}
    </fieldset>
  );
}

/* ─────────────────────────── SegmentedControl ─────────────────────────── */

export interface SegmentOption<V extends string = string> {
  value: V;
  label: ReactNode;
  icon?: IconLike;
  /** Accessible label when `label` is only an icon. */
  ariaLabel?: string;
  disabled?: boolean;
}

export interface SegmentedControlProps<V extends string = string> {
  options: SegmentOption<V>[];
  value?: V;
  defaultValue?: V;
  onChange?: (value: V) => void;
  /** Accessible name for the group. */
  'aria-label': string;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  className?: string;
}

/** Compact single choice (Day / Week, Dark / Sol…). Radio-group semantics with roving focus. */
export function SegmentedControl<V extends string = string>({
  options,
  value,
  defaultValue,
  onChange,
  size = 'md',
  fullWidth,
  className,
  'aria-label': ariaLabel,
}: SegmentedControlProps<V>) {
  const layoutId = useId();
  const [selected, setSelected] = useControllableState<V | undefined>(
    value,
    defaultValue ?? options[0]?.value,
    (v) => v && onChange?.(v),
  );
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const move = (event: KeyboardEvent, index: number) => {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    let next = -1;
    if (event.key in keys) {
      const dir = keys[event.key] ?? 1;
      for (let i = 1; i <= options.length; i += 1) {
        const candidate = (index + dir * i + options.length) % options.length;
        if (!options[candidate]?.disabled) {
          next = candidate;
          break;
        }
      }
    } else if (event.key === 'Home') next = options.findIndex((o) => !o.disabled);
    else if (event.key === 'End') next = options.length - 1 - [...options].reverse().findIndex((o) => !o.disabled);
    if (next < 0) return;
    event.preventDefault();
    const option = options[next];
    if (option) {
      setSelected(option.value);
      refs.current[next]?.focus();
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        'relative inline-flex items-center gap-0.5 rounded-pill border border-border bg-surface-2/80 p-1',
        fullWidth && 'flex w-full',
        className,
      )}
    >
      {options.map((option, index) => {
        const active = option.value === selected;
        return (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={option.ariaLabel}
            disabled={option.disabled}
            tabIndex={active ? 0 : -1}
            onClick={() => setSelected(option.value)}
            onKeyDown={(e) => move(e, index)}
            className={cn(
              'relative inline-flex items-center justify-center gap-1.5 rounded-pill font-semibold whitespace-nowrap transition-colors duration-200 disabled:opacity-40',
              size === 'md' ? 'h-9 px-4 text-sm pointer-coarse:h-10' : 'h-8 px-3 text-caption',
              fullWidth && 'flex-1',
              active ? 'text-primary-fg' : 'text-muted hover:text-fg',
              '[&_svg]:size-4',
            )}
          >
            {active ? (
              <motion.span
                layoutId={`seg-${layoutId}`}
                className="absolute inset-0 rounded-pill bg-primary shadow-[0_4px_14px_-4px_rgb(14_165_233/0.5)]"
                transition={{ type: 'spring', stiffness: 500, damping: 38 }}
              />
            ) : null}
            <span className="relative inline-flex items-center gap-1.5">
              {renderIcon(option.icon)}
              {option.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
