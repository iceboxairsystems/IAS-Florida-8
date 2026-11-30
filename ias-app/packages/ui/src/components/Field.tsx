import { useId, type ReactNode } from 'react';
import { CircleAlert } from 'lucide-react';
import { cn } from '../lib/cn';
import { useT } from '../providers/I18nProvider';

/** Shared look of text-like controls (Input, Textarea, Select, DateInput, Combobox). */
export const controlClasses =
  'w-full min-w-0 rounded-md border border-border-strong bg-surface-1 text-fg placeholder:text-subtle ' +
  'text-[0.9375rem] pointer-coarse:text-base transition-[border-color,box-shadow,background-color] duration-150 ' +
  'hover:border-primary/60 focus:outline-none focus-visible:outline-none focus:border-focus focus:ring-4 focus:ring-focus/20 ' +
  'aria-invalid:border-danger aria-invalid:focus:ring-danger/20 disabled:cursor-not-allowed disabled:opacity-50 read-only:bg-surface-2';

export const controlSizes = {
  sm: 'h-10 px-3 pointer-coarse:h-11',
  md: 'h-12 px-3.5',
} as const;

export type ControlSize = keyof typeof controlSizes;

export interface FieldIds {
  inputId: string;
  hintId?: string;
  errorId?: string;
  describedBy?: string;
}

export function useFieldIds(id: string | undefined, hint: unknown, error: unknown): FieldIds {
  const auto = useId();
  const inputId = id ?? `f${auto}`;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return { inputId, hintId, errorId, describedBy };
}

export interface FieldProps {
  label?: ReactNode;
  /** Keep the label for screen readers only. */
  hideLabel?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  /** Shows "(optional)" next to the label. */
  optional?: boolean;
  /** Something on the right of the label row (e.g. a "Forgot?" link). */
  labelAside?: ReactNode;
  ids: FieldIds;
  className?: string;
  children: ReactNode;
}

/** Label + control + hint + error, wired with aria-describedby. */
export function Field({ label, hideLabel, hint, error, required, optional, labelAside, ids, className, children }: FieldProps) {
  const t = useT();
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      {label ? (
        <div className={cn('flex items-baseline justify-between gap-3', hideLabel && 'visually-hidden')}>
          <label htmlFor={ids.inputId} className="text-sm font-semibold text-fg">
            {label}
            {required ? (
              <span aria-hidden className="ml-0.5 text-accent">
                *
              </span>
            ) : null}
            {optional ? <span className="ml-1.5 font-normal text-subtle">({t('ui.optional')})</span> : null}
          </label>
          {labelAside}
        </div>
      ) : null}
      {children}
      {error ? (
        <p id={ids.errorId} className="flex items-start gap-1.5 text-caption font-medium text-danger">
          <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}
      {hint ? (
        <p id={ids.hintId} className="text-caption text-subtle">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
