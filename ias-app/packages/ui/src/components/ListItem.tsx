import type { HTMLAttributes, MouseEventHandler, ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '../lib/cn';

export interface ListProps extends HTMLAttributes<HTMLUListElement> {
  /** Card container with dividers (default) or bare. */
  variant?: 'inset' | 'plain';
}

/** Vertical list of ListItems. */
export function List({ variant = 'inset', className, ...props }: ListProps) {
  return (
    <ul
      role="list"
      className={cn(
        'flex flex-col',
        variant === 'inset' && 'divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-1 shadow-card',
        className,
      )}
      {...props}
    />
  );
}

export interface ListItemProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Avatar, icon tile… */
  leading?: ReactNode;
  /** Right side, above the chevron: amount, time, status. */
  meta?: ReactNode;
  /** Replaces the chevron. Pass null to hide it. */
  trailing?: ReactNode;
  href?: string;
  onClick?: MouseEventHandler<HTMLElement>;
  selected?: boolean;
  /** Render as <div> instead of <li> (outside a List). */
  as?: 'li' | 'div';
  className?: string;
  children?: ReactNode;
}

/** A row: leading visual, title/subtitle, meta and a chevron when it navigates. 56px+ tall. */
export function ListItem({
  title,
  subtitle,
  leading,
  meta,
  trailing,
  href,
  onClick,
  selected,
  as: Tag = 'li',
  className,
  children,
}: ListItemProps) {
  const interactive = Boolean(href || onClick);
  const chevron =
    trailing === undefined ? (
      interactive ? (
        <ChevronRight aria-hidden className="size-5 shrink-0 text-subtle transition-transform duration-200 group-hover/li:translate-x-0.5" />
      ) : null
    ) : (
      trailing
    );

  const content = (
    <>
      {leading ? <span className="shrink-0">{leading}</span> : null}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[0.9375rem] leading-snug font-semibold text-fg">{title}</span>
        {subtitle ? <span className="truncate text-caption text-muted">{subtitle}</span> : null}
        {children}
      </span>
      {meta ? <span className="flex shrink-0 flex-col items-end gap-1 text-right text-sm">{meta}</span> : null}
      {chevron}
    </>
  );

  const rowClass = cn(
    'group/li flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left',
    interactive && 'transition-colors duration-150 hover:bg-fg/4 active:bg-fg/7',
    selected && 'bg-primary/8 shadow-[inset_3px_0_0_var(--ias-primary)]',
  );

  return (
    <Tag className={cn('list-none', className)}>
      {href ? (
        <a href={href} onClick={onClick} className={rowClass} aria-current={selected ? 'page' : undefined}>
          {content}
        </a>
      ) : onClick ? (
        <button type="button" onClick={onClick} className={rowClass} aria-pressed={selected}>
          {content}
        </button>
      ) : (
        <div className={rowClass}>{content}</div>
      )}
    </Tag>
  );
}
