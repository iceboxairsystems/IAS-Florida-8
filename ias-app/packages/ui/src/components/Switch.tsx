import { forwardRef, useId, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { useControllableState } from '../lib/hooks';

export interface SwitchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'value' | 'defaultValue'> {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
  /** Put the switch before the label (default: label left, switch right). */
  switchFirst?: boolean;
  size?: 'sm' | 'md';
}

/** On/off toggle (role="switch"). Use for settings that apply immediately. */
export const Switch = forwardRef<HTMLButtonElement, SwitchProps>(function Switch(
  {
    checked: checkedProp,
    defaultChecked = false,
    onCheckedChange,
    label,
    description,
    switchFirst,
    size = 'md',
    className,
    disabled,
    id,
    ...props
  },
  ref,
) {
  const [checked, setChecked] = useControllableState(checkedProp, defaultChecked, onCheckedChange);
  const auto = useId();
  const switchId = id ?? `sw${auto}`;
  const labelId = label ? `${switchId}-label` : undefined;
  const descId = description ? `${switchId}-desc` : undefined;

  const track = size === 'md' ? 'h-8 w-13' : 'h-6 w-10';
  const thumb = size === 'md' ? 'size-6 data-[on=true]:translate-x-5' : 'size-4.5 data-[on=true]:translate-x-4';

  const control = (
    <button
      ref={ref}
      id={switchId}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelId}
      aria-describedby={descId}
      disabled={disabled}
      onClick={() => setChecked(!checked)}
      data-on={checked}
      className={cn(
        'relative inline-flex shrink-0 items-center rounded-full border p-[3px] transition-[background-color,border-color,box-shadow] duration-200 ease-out-expo',
        'before:absolute before:-inset-1.5 before:content-[""]',
        track,
        checked ? 'border-transparent bg-primary shadow-glow-ice' : 'border-border-strong bg-surface-3',
        'disabled:opacity-45',
      )}
      {...props}
    >
      <span
        data-on={checked}
        className={cn(
          'block rounded-full shadow-[0_2px_6px_rgb(0_0_0/0.3)] transition-transform duration-250 ease-spring',
          checked ? 'bg-primary-fg' : 'bg-fg/85',
          thumb,
        )}
      />
    </button>
  );

  if (!label && !description) return <span className={className}>{control}</span>;

  return (
    <div className={cn('flex min-h-11 items-center gap-4 py-1.5', switchFirst && 'flex-row-reverse justify-end', className)}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {label ? (
          <span
            id={labelId}
            className={cn('text-[0.9375rem] font-medium text-fg', !disabled && 'cursor-pointer')}
            onClick={() => !disabled && setChecked(!checked)}
          >
            {label}
          </span>
        ) : null}
        {description ? (
          <span id={descId} className="text-caption text-muted">
            {description}
          </span>
        ) : null}
      </div>
      {control}
    </div>
  );
});
