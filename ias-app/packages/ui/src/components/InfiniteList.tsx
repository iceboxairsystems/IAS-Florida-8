import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { useEvent } from '../lib/hooks';
import { useT } from '../providers/I18nProvider';
import { Button } from './Button';
import { ErrorState } from './EmptyState';

export interface LoadMoreProps {
  onLoadMore: () => void;
  hasMore: boolean;
  loading?: boolean;
  /** Shows "Showing 20 of 134". */
  shown?: number;
  total?: number;
  className?: string;
}

/** "Load more" button with a count; marks the end of the list (not "all done": the rows may still need work). */
export function LoadMore({ onLoadMore, hasMore, loading, shown, total, className }: LoadMoreProps) {
  const t = useT();
  return (
    <div className={cn('flex flex-col items-center gap-2 py-4', className)}>
      {shown !== undefined && total !== undefined ? (
        <p className="text-caption text-subtle tabular-nums" aria-live="polite">
          {t('ui.showingCount', { shown, total })}
        </p>
      ) : null}
      {hasMore ? (
        <Button variant="outline" size="sm" loading={loading} onClick={onLoadMore}>
          {t('ui.showMore')}
        </Button>
      ) : (
        <p className="text-caption text-subtle">{t('ui.endOfList')}</p>
      )}
    </div>
  );
}

export interface InfiniteListProps<T> {
  items: T[];
  renderItem: (item: T, index: number) => ReactNode;
  getKey: (item: T) => string;
  hasMore: boolean;
  /** Called when the end comes into view (and from the fallback button). */
  onLoadMore: () => void;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  /** Shown when there are no items and nothing is loading. */
  empty?: ReactNode;
  /** Shown while the first page loads. */
  skeleton?: ReactNode;
  total?: number;
  as?: 'ul' | 'div';
  className?: string;
  /** Start loading this many px before the end. Default 600. */
  rootMargin?: number;
}

/** Cursor-paginated list ({ items, nextCursor }) that loads more on scroll, with a button fallback. */
export function InfiniteList<T>({
  items,
  renderItem,
  getKey,
  hasMore,
  onLoadMore,
  loading,
  error,
  onRetry,
  empty,
  skeleton,
  total,
  as = 'ul',
  className,
  rootMargin = 600,
}: InfiniteListProps<T>) {
  const sentinel = useRef<HTMLDivElement>(null);
  const load = useEvent(onLoadMore);
  const canLoad = hasMore && !loading && !error;

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !canLoad || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) load();
      },
      { rootMargin: `0px 0px ${rootMargin}px 0px` },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [canLoad, load, rootMargin, items.length]);

  if (items.length === 0 && loading && skeleton) return <>{skeleton}</>;
  if (items.length === 0 && error) return <ErrorState size="sm" onRetry={onRetry} />;
  if (items.length === 0 && !loading && !hasMore && empty) return <>{empty}</>;

  const Tag = as;
  return (
    <div className={className}>
      <Tag role={as === 'ul' ? 'list' : undefined} className="flex flex-col">
        {items.map((item, index) => (
          <Fragment key={getKey(item)}>{renderItem(item, index)}</Fragment>
        ))}
      </Tag>
      <div ref={sentinel} aria-hidden className="h-px" />
      {error ? (
        <ErrorState size="sm" onRetry={onRetry} />
      ) : (
        <LoadMore hasMore={hasMore} loading={loading} onLoadMore={onLoadMore} shown={total !== undefined ? items.length : undefined} total={total} />
      )}
    </div>
  );
}
