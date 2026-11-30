import { forwardRef, useEffect, useId, useImperativeHandle, useRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { Check, Minus } from 'lucide-react';
import { cn } from '../lib/cn';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> {
  label?: ReactNode;
  description?: ReactNode;
  /** Mixed state ("some selected"). */
  indeterminate?: boolean;
  error?: ReactNode;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, description, indeterminate, error, className, id, disabled, ...props },
  ref,
) {
  const auto = useId();
  const inputId = id ?? `cb${auto}`;
  const inner = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => inner.current as HTMLInputElement);
  useEffect(() => {
    if (inner.current) inner.current.indeterminate = Boolean(indeterminate);
  }, [indeterminate]);

  const descId = description ? `${inputId}-desc` : undefined;
  const errId = error ? `${inputId}-err` : undefined;

  return (
    <div className={cn('flex flex-col', className)}>
      <label
        htmlFor={inputId}
        className={cn(
          'group/cb flex min-h-11 items-start gap-3 py-2.5',
          disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        )}
      >
        <span className="relative mt-px grid size-5.5 shrink-0 place-items-center">
          <input
            ref={inner}
            id={inputId}
            type="checkbox"
            disabled={disabled}
            aria-describedby={[descId, errId].filter(Boolean).join(' ') || undefined}
            aria-invalid={error ? true : undefined}
            className={cn(
              'peer size-5.5 appearance-none rounded-[7px] border-[1.5px] border-border-strong bg-surface-1 transition-[background-color,border-color,box-shadow] duration-150',
              'checked:border-primary checked:bg-primary indeterminate:border-primary indeterminate:bg-primary',
              'group-hover/cb:border-primary/70 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus/30',
              'aria-invalid:border-danger',
            )}
            {...props}
          />
          <Check
            aria-hidden
            strokeWidth={3.2}
            className="pointer-events-none absolute size-3.5 scale-50 text-primary-fg opacity-0 transition-[opacity,transform] duration-150 ease-spring peer-checked:scale-100 peer-checked:opacity-100 peer-indeterminate:opacity-0"
          />
          <Minus
            aria-hidden
            strokeWidth={3.2}
            className="pointer-events-none absolute size-3.5 text-primary-fg opacity-0 peer-indeterminate:opacity-100"
          />
        </span>
        {label || description ? (
          <span className="flex min-w-0 flex-col gap-0.5">
            {label ? <span className="text-[0.9375rem] leading-snug font-medium text-fg">{label}</span> : null}
            {description ? (
              <span id={descId} className="text-caption text-muted">
                {description}
              </span>
            ) : null}
          </span>
        ) : null}
      </label>
      {error ? (
        <p id={errId} className="pl-8.5 text-caption font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
});
