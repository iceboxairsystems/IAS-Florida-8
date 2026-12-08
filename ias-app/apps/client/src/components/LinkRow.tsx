import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { cn } from '@ias/ui';
import { Rise, Stagger } from './motion/Reveal';

export interface LinkRowProps {
  to: string;
  title: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  meta?: ReactNode;
  /** Extra lines under the subtitle. */
  children?: ReactNode;
  className?: string;
  state?: unknown;
}

/** A tappable row that navigates with the router (like @ias/ui ListItem, without a page reload). */
export function LinkRow({ to, title, subtitle, leading, meta, children, className, state }: LinkRowProps) {
  return (
    <Rise as="li" className={cn('list-none', className)}>
      <Link
        to={to}
        state={state}
        className="group/li flex min-h-16 w-full items-center gap-3 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-fg/4 active:bg-fg/7"
      >
        {leading ? <span className="shrink-0">{leading}</span> : null}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="line-clamp-2 text-[0.9375rem] leading-snug font-semibold text-fg">{title}</span>
          {subtitle ? <span className="truncate text-caption text-muted">{subtitle}</span> : null}
          {children}
        </span>
        {meta ? <span className="flex shrink-0 flex-col items-end gap-1 text-right text-sm">{meta}</span> : null}
        <ChevronRight aria-hidden className="size-5 shrink-0 text-subtle transition-transform duration-200 group-hover/li:translate-x-0.5" />
      </Link>
    </Rise>
  );
}

/** Card container with dividers for LinkRows; rows reveal one after another on first paint. */
export function RowList({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <Stagger
      as="ul"
      stagger={0.05}
      aria-label={label}
      className={cn('surface-lift flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-1', className)}
    >
      {children}
    </Stagger>
  );
}
