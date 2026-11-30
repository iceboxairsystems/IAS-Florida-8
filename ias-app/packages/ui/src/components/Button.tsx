import { forwardRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { Spinner } from './primitives';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

const base =
  'group/button relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-pill border font-semibold tracking-[-0.005em] ' +
  'transition-[transform,background-color,background-image,box-shadow,color,border-color,filter] duration-200 ease-out-expo ' +
  'active:scale-[0.97] disabled:pointer-events-none aria-disabled:pointer-events-none aria-disabled:opacity-45 ' +
  '[&_svg]:size-[1.15em] [&_svg]:shrink-0';

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-sunset text-on-sunset border-transparent shadow-glow-sunset hover:[background-image:var(--ias-grad-sunset-hover)] hover:shadow-[0_14px_36px_-8px_rgb(249_115_22/0.6)] ' +
    'disabled:[background-image:none] disabled:bg-surface-3 disabled:text-subtle disabled:shadow-none',
  secondary: 'bg-primary/12 text-primary border-primary/25 hover:bg-primary/20 hover:border-primary/40 disabled:opacity-45',
  outline: 'bg-transparent text-fg border-border-strong hover:bg-fg/5 hover:border-primary/70 disabled:opacity-45',
  ghost: 'bg-transparent text-fg border-transparent hover:bg-fg/7 disabled:opacity-45',
  danger:
    'bg-danger-solid text-white border-transparent shadow-[0_8px_24px_-10px_rgb(225_29_72/0.7)] hover:brightness-110 ' +
    'disabled:bg-surface-3 disabled:text-subtle disabled:shadow-none',
};

const sizes: Record<ButtonSize, string> = {
  sm: 'h-10 px-4 text-sm pointer-coarse:h-11',
  md: 'h-11 px-5 text-[0.9375rem]',
  lg: 'h-13 px-7 text-base',
};

const iconOnlySizes: Record<ButtonSize, string> = {
  sm: 'size-10 pointer-coarse:size-11',
  md: 'size-11',
  lg: 'size-13',
};

export interface ButtonStyleOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  iconOnly?: boolean;
  className?: string;
}

/** Button classes for other elements, e.g. a router <Link>: `<Link className={buttonClasses({ variant: 'outline' })}>`. */
export function buttonClasses({
  variant = 'primary',
  size = 'md',
  fullWidth,
  iconOnly,
  className,
}: ButtonStyleOptions = {}): string {
  return cn(base, variants[variant], iconOnly ? iconOnlySizes[size] : sizes[size], fullWidth && 'w-full', className);
}

interface CommonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner, disables the button and sets aria-busy. */
  loading?: boolean;
  iconLeft?: ReactNode;
  iconRight?: ReactNode;
  fullWidth?: boolean;
}

export interface ButtonProps extends CommonProps, ButtonHTMLAttributes<HTMLButtonElement> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, loading, iconLeft, iconRight, fullWidth, className, children, disabled, type = 'button', ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClasses({ variant, size, fullWidth, className })}
      {...props}
    >
      {loading ? <Spinner /> : iconLeft}
      {children != null ? <span className="truncate">{children}</span> : null}
      {iconRight}
    </button>
  );
});

export interface ButtonLinkProps extends CommonProps, AnchorHTMLAttributes<HTMLAnchorElement> {}

/** An <a> that looks like a Button (use for real navigation). */
export const ButtonLink = forwardRef<HTMLAnchorElement, ButtonLinkProps>(function ButtonLink(
  { variant, size, loading, iconLeft, iconRight, fullWidth, className, children, ...props },
  ref,
) {
  return (
    <a ref={ref} className={buttonClasses({ variant, size, fullWidth, className })} {...props}>
      {loading ? <Spinner /> : iconLeft}
      {children != null ? <span className="truncate">{children}</span> : null}
      {iconRight}
    </a>
  );
});
