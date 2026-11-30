import {
  forwardRef,
  useCallback,
  useLayoutEffect,
  useRef,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { cn } from '../lib/cn';
import { controlClasses, controlSizes, Field, useFieldIds, type ControlSize } from './Field';

interface FieldLikeProps {
  label?: ReactNode;
  hideLabel?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  labelAside?: ReactNode;
  /** Class for the outer wrapper (label + control + messages). */
  wrapperClassName?: string;
}

export interface InputProps extends FieldLikeProps, Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: ControlSize;
  /** Icon or text inside the field, on the left (e.g. <Search />, "$"). */
  leading?: ReactNode;
  /** Icon, text or a small button inside the field, on the right. */
  trailing?: ReactNode;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    label,
    hideLabel,
    hint,
    error,
    optional,
    labelAside,
    wrapperClassName,
    size = 'md',
    leading,
    trailing,
    id,
    className,
    required,
    ...props
  },
  ref,
) {
  const ids = useFieldIds(id, hint, error);
  return (
    <Field
      label={label}
      hideLabel={hideLabel}
      hint={hint}
      error={error}
      required={required}
      optional={optional}
      labelAside={labelAside}
      ids={ids}
      className={wrapperClassName}
    >
      <div className="relative flex items-center">
        {leading ? (
          <span className="pointer-events-none absolute left-3.5 flex items-center text-subtle [&_svg]:size-[1.15rem]">
            {leading}
          </span>
        ) : null}
        <input
          ref={ref}
          id={ids.inputId}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={ids.describedBy}
          className={cn(controlClasses, controlSizes[size], leading && 'pl-10.5', trailing && 'pr-11', className)}
          {...props}
        />
        {trailing ? (
          <span className="absolute right-1.5 flex items-center text-subtle [&_svg]:size-[1.15rem]">{trailing}</span>
        ) : null}
      </div>
    </Field>
  );
});

export interface TextareaProps extends FieldLikeProps, TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Grow with the content up to `maxRows`. */
  autoGrow?: boolean;
  maxRows?: number;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  {
    label,
    hideLabel,
    hint,
    error,
    optional,
    labelAside,
    wrapperClassName,
    id,
    className,
    required,
    autoGrow,
    maxRows = 12,
    rows = 4,
    onInput,
    ...props
  },
  ref,
) {
  const ids = useFieldIds(id, hint, error);
  const inner = useRef<HTMLTextAreaElement | null>(null);

  const resize = useCallback(() => {
    const el = inner.current;
    if (!el || !autoGrow) return;
    el.style.height = 'auto';
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 22;
    const max = lineHeight * maxRows + 24;
    el.style.height = `${Math.min(el.scrollHeight + 2, max)}px`;
    el.style.overflowY = el.scrollHeight + 2 > max ? 'auto' : 'hidden';
  }, [autoGrow, maxRows]);

  useLayoutEffect(resize, [resize, props.value]);

  return (
    <Field
      label={label}
      hideLabel={hideLabel}
      hint={hint}
      error={error}
      required={required}
      optional={optional}
      labelAside={labelAside}
      ids={ids}
      className={wrapperClassName}
    >
      <textarea
        ref={(node) => {
          inner.current = node;
          if (typeof ref === 'function') ref(node);
          else if (ref) ref.current = node;
        }}
        id={ids.inputId}
        rows={rows}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy}
        onInput={(e) => {
          resize();
          onInput?.(e);
        }}
        className={cn(controlClasses, 'min-h-24 resize-y px-3.5 py-3 leading-relaxed', autoGrow && 'resize-none', className)}
        {...props}
      />
    </Field>
  );
});
