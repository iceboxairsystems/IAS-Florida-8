import { useEffect, useState, type HTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../lib/cn';

/** Hidden on screen, read by screen readers. */
export function VisuallyHidden({ children, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className="visually-hidden" {...props}>
      {children}
    </span>
  );
}

export interface SpinnerProps {
  className?: string;
  /** Accessible label. Omit when a parent already announces the busy state. */
  label?: string;
}

/** Circular loading indicator; inherits the text color. */
export function Spinner({ className, label }: SpinnerProps) {
  return (
    <span role={label ? 'status' : undefined} className={cn('inline-flex', className)}>
      <svg viewBox="0 0 24 24" fill="none" aria-hidden className="size-[1.15em] animate-spin">
        <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeOpacity="0.22" strokeWidth="3" />
        <path d="M21.5 12a9.5 9.5 0 0 0-9.5-9.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>
      {label ? <VisuallyHidden>{label}</VisuallyHidden> : null}
    </span>
  );
}

/** Renders children into document.body (after mount, so it is SSR-safe). */
export function Portal({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted ? createPortal(children, document.body) : null;
}

/** Fixed, full-viewport aurora glow like the website background. */
export function AuroraBackground({ className, grid = true }: { className?: string; grid?: boolean }) {
  return (
    <div aria-hidden className={cn('pointer-events-none fixed inset-0 z-0', className)}>
      <div className="aurora absolute inset-0" />
      {grid ? (
        <div className="grid-pattern absolute inset-0 [mask-image:radial-gradient(ellipse_at_top,black_20%,transparent_75%)]" />
      ) : null}
    </div>
  );
}

export function Divider({ className, label }: { className?: string; label?: ReactNode }) {
  if (!label) return <hr className={cn('border-0 border-t border-border', className)} />;
  return (
    <div role="separator" className={cn('flex items-center gap-3 text-caption text-subtle', className)}>
      <span className="h-px flex-1 bg-border" />
      {label}
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

/** Small keyboard hint, e.g. <Kbd>/</Kbd>. */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-xs border border-border bg-surface-2 px-1 font-mono text-[0.6875rem] text-muted',
        className,
      )}
    >
      {children}
    </kbd>
  );
}
