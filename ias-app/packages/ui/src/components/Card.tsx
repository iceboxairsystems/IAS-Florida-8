import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '../lib/cn';

export type CardVariant = 'surface' | 'glass' | 'outline' | 'elevated' | 'featured';
export type CardPadding = 'none' | 'sm' | 'md' | 'lg';

const variantClass: Record<CardVariant, string> = {
  surface: 'bg-surface-1 border border-border shadow-card',
  glass: 'glass gradient-border shadow-card',
  outline: 'bg-transparent border border-border',
  elevated: 'bg-surface-2 border border-border shadow-pop',
  featured:
    'gradient-border border border-transparent bg-[linear-gradient(135deg,rgb(251_146_60/0.12),rgb(244_63_94/0.05),rgb(14_165_233/0.12))] bg-surface-1 shadow-[0_0_60px_-20px_rgb(251_146_60/0.45)]',
};

const paddingClass: Record<CardPadding, string> = {
  none: '',
  sm: 'p-3.5',
  md: 'p-4 sm:p-5',
  lg: 'p-5 sm:p-7',
};

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
  padding?: CardPadding;
  /** Hover lift + focus ring; use when the whole card is clickable (wrap a link/button inside or pass onClick). */
  interactive?: boolean;
  as?: 'div' | 'section' | 'article' | 'li' | 'aside';
}

export const Card = forwardRef<HTMLDivElement, CardProps>(function Card(
  { variant = 'surface', padding = 'md', interactive, as = 'div', className, ...props },
  ref,
) {
  /* The element changes, the props are the same HTML attributes. */
  const Tag = as as 'div';
  return (
    <Tag
      ref={ref}
      className={cn(
        'relative rounded-xl text-fg',
        variantClass[variant],
        paddingClass[padding],
        interactive &&
          'cursor-pointer transition-[transform,box-shadow,border-color] duration-300 ease-out-expo hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-glow-ice focus-within:border-primary/40',
        className,
      )}
      {...props}
    />
  );
});

export interface CardHeaderProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: ReactNode;
  description?: ReactNode;
  /** Small label above the title. */
  eyebrow?: ReactNode;
  /** Right side (button, menu, badge). */
  action?: ReactNode;
  icon?: ReactNode;
}

export function CardHeader({ title, description, eyebrow, action, icon, className, children, ...props }: CardHeaderProps) {
  return (
    <div className={cn('mb-4 flex items-start gap-3', className)} {...props}>
      {icon}
      <div className="min-w-0 flex-1">
        {eyebrow ? <div className="eyebrow mb-1.5 text-accent">{eyebrow}</div> : null}
        {title ? <CardTitle>{title}</CardTitle> : null}
        {description ? <CardDescription className="mt-1">{description}</CardDescription> : null}
        {children}
      </div>
      {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
    </div>
  );
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn('font-display text-heading font-medium text-fg', className)} {...props} />;
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-sm text-muted', className)} {...props} />;
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('min-w-0', className)} {...props} />;
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('mt-5 flex flex-wrap items-center justify-end gap-2.5 border-t border-border pt-4', className)}
      {...props}
    />
  );
}
