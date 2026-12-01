import { forwardRef, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router';
import { buttonClasses, type ButtonSize, type ButtonVariant } from '@ias/ui';

export interface LinkButtonProps extends Omit<LinkProps, 'className'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  iconLeft?: ReactNode;
  iconRight?: ReactNode;
  className?: string;
}

/** A router <Link> that looks like a Button (client-side navigation, real link semantics). */
export const LinkButton = forwardRef<HTMLAnchorElement, LinkButtonProps>(function LinkButton(
  { variant, size, fullWidth, iconLeft, iconRight, className, children, ...props },
  ref,
) {
  return (
    <Link ref={ref} className={buttonClasses({ variant, size, fullWidth, className })} {...props}>
      {iconLeft}
      {children != null ? <span className="truncate">{children as ReactNode}</span> : null}
      {iconRight}
    </Link>
  );
});
