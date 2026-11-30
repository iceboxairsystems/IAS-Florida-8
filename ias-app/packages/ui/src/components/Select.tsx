import { forwardRef, type ReactNode, type SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../lib/cn';
import { controlClasses, controlSizes, Field, useFieldIds, type ControlSize } from './Field';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  label?: ReactNode;
  hideLabel?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  size?: ControlSize;
  /** Options; or pass <option>/<optgroup> children. */
  options?: SelectOption[];
  /** Disabled first option shown while nothing is selected. */
  placeholder?: string;
  leading?: ReactNode;
  wrapperClassName?: string;
}

/** Native <select> (best on phones: it opens the OS picker), styled like the other fields. */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  {
    label,
    hideLabel,
    hint,
    error,
    optional,
    size = 'md',
    options,
    placeholder,
    leading,
    wrapperClassName,
    id,
    className,
    required,
    children,
    value,
    defaultValue,
    ...props
  },
  ref,
) {
  const ids = useFieldIds(id, hint, error);
  const showPlaceholder = placeholder !== undefined;
  return (
    <Field
      label={label}
      hideLabel={hideLabel}
      hint={hint}
      error={error}
      required={required}
      optional={optional}
      ids={ids}
      className={wrapperClassName}
    >
      <div className="relative flex items-center">
        {leading ? (
          <span className="pointer-events-none absolute left-3.5 flex items-center text-subtle [&_svg]:size-[1.15rem]">
            {leading}
          </span>
        ) : null}
        <select
          ref={ref}
          id={ids.inputId}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={ids.describedBy}
          value={value}
          defaultValue={value === undefined && defaultValue === undefined && showPlaceholder ? '' : defaultValue}
          className={cn(
            controlClasses,
            controlSizes[size],
            'appearance-none pr-10 [&:has(option[value=""]:checked)]:text-subtle',
            leading && 'pl-10.5',
            className,
          )}
          {...props}
        >
          {showPlaceholder ? (
            <option value="" disabled={required}>
              {placeholder}
            </option>
          ) : null}
          {options?.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
          {children}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute right-3.5 size-[1.15rem] text-subtle" />
      </div>
    </Field>
  );
});
