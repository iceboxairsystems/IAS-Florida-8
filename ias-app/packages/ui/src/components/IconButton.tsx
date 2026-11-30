import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { renderIcon, type IconLike } from '../lib/icon';
import { buttonClasses, type ButtonSize, type ButtonVariant } from './Button';
import { Spinner } from './primitives';
import { Tooltip } from './Tooltip';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Accessible name (required): it's the only text the button has. */
  label: string;
  icon: IconLike;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** Also show `label` as a tooltip on hover/focus (desktop). */
  tooltip?: boolean;
  /** Small count/dot on the corner (e.g. unread notifications). */
  badge?: ReactNode;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, variant = 'ghost', size = 'md', loading, tooltip, badge, className, disabled, type = 'button', ...props },
  ref,
) {
  const button = (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClasses({
        variant,
        size,
        iconOnly: true,
        className: cn('px-0 [&_svg]:size-5', className),
      })}
      {...props}
    >
      {loading ? <Spinner /> : renderIcon(icon)}
      {badge != null && badge !== false ? (
        <span className="absolute -top-0.5 -right-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-[0.6875rem] leading-none font-bold text-accent-fg ring-2 ring-bg">
          {badge === true ? '' : badge}
        </span>
      ) : null}
    </button>
  );
  return tooltip ? <Tooltip content={label}>{button}</Tooltip> : button;
});
