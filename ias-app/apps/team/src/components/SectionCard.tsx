import type { ReactNode } from 'react';
import { Card, CardHeader, Skeleton } from '@ias/ui';

/** Card with a header row, flush content (lists) and an optional footer link. */
export function SectionCard({
  title,
  description,
  action,
  footer,
  children,
  variant = 'surface',
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  variant?: 'surface' | 'glass';
  className?: string;
}) {
  return (
    <Card padding="none" variant={variant} className={className}>
      <div className="p-4 pb-2 sm:p-5 sm:pb-2">
        <CardHeader className="mb-0" title={title} description={description} action={action} />
      </div>
      {children}
      {footer ? <div className="border-t border-border px-4 py-3 sm:px-5">{footer}</div> : null}
    </Card>
  );
}

SectionCard.Skeleton = function SectionCardSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <Card padding="none">
      <div className="p-5 pb-3">
        <Skeleton className="h-5 w-40" />
      </div>
      <div className="grid gap-4 px-5 pb-5">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton variant="circle" className="size-10" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3.5 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
};
