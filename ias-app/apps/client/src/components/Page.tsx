import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { cn, PageHeader, type PageHeaderProps } from '@ias/ui';
import { usePageTitle } from '../lib/title';

export interface PageProps extends Omit<PageHeaderProps, 'back' | 'children'> {
  /** Where "Back" goes (router path). Omit for top-level pages. */
  backTo?: string;
  backLabel?: string;
  /** Under the title (tabs, filters). */
  headerExtra?: ReactNode;
  /** Max width of the page content. */
  width?: 'narrow' | 'medium' | 'wide';
  /** Browser tab title when `title` is not plain text (e.g. a skeleton while loading). */
  documentTitle?: string;
  children: ReactNode;
  className?: string;
}

const widths = { narrow: 'max-w-2xl', medium: 'max-w-4xl', wide: 'max-w-6xl' };

/** A screen: title block (with router-aware Back) and content, centered on desktop. */
export function Page({ backTo, backLabel, headerExtra, width = 'medium', documentTitle, children, className, ...header }: PageProps) {
  const navigate = useNavigate();
  usePageTitle(documentTitle ?? (typeof header.title === 'string' ? header.title : null));
  return (
    <div className={cn('mx-auto w-full', widths[width], className)}>
      <PageHeader
        {...header}
        back={backTo ? { onClick: () => navigate(backTo), label: backLabel } : undefined}
      >
        {headerExtra}
      </PageHeader>
      {children}
    </div>
  );
}

/** A titled block inside a page. */
export function Section({
  title,
  action,
  description,
  children,
  className,
  id,
}: {
  title: ReactNode;
  action?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section aria-labelledby={headingId} className={cn('flex flex-col gap-3', className)}>
      <div className={cn('flex justify-between gap-3', description ? 'items-end' : 'items-center')}>
        <div className="min-w-0">
          <h2 id={headingId} className="font-display text-heading font-normal text-fg">
            {title}
          </h2>
          {description ? <p className="mt-0.5 text-sm text-muted">{description}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}
