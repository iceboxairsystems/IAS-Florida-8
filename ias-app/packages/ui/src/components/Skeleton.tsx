import type { HTMLAttributes } from 'react';
import { cn } from '../lib/cn';

export interface SkeletonProps extends HTMLAttributes<HTMLDivElement> {
  variant?: 'rect' | 'circle' | 'text';
}

/** Shimmering placeholder. Size it with classes: <Skeleton className="h-6 w-40" />. */
export function Skeleton({ variant = 'rect', className, ...props }: SkeletonProps) {
  return (
    <div
      aria-hidden
      className={cn(
        'skeleton',
        variant === 'circle' ? 'rounded-full' : variant === 'text' ? 'h-3.5 rounded-xs' : 'rounded-md',
        className,
      )}
      {...props}
    />
  );
}

/** A few lines of text, the last one shorter. */
export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div aria-hidden className={cn('flex flex-col gap-2.5', className)}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} variant="text" className={i === lines - 1 ? 'w-3/5' : 'w-full'} />
      ))}
    </div>
  );
}

/** Placeholder for a list row (avatar + two lines). */
export function SkeletonRow({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn('flex items-center gap-3 py-3', className)}>
      <Skeleton variant="circle" className="size-10 shrink-0" />
      <div className="flex flex-1 flex-col gap-2">
        <Skeleton variant="text" className="w-2/5" />
        <Skeleton variant="text" className="h-3 w-3/5" />
      </div>
      <Skeleton className="h-6 w-16 rounded-pill" />
    </div>
  );
}
