import type { MouseEventHandler, ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { cn } from '../lib/cn';
import { useT } from '../providers/I18nProvider';

export interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Small uppercase label above the title (e.g. "J-1042"). */
  eyebrow?: ReactNode;
  /** Buttons on the right (wrap below the title on phones). */
  actions?: ReactNode;
  /** Back button: give an href or an onClick. */
  back?: { href?: string; onClick?: MouseEventHandler<HTMLElement>; label?: string };
  /** Pills/badges next to the title. */
  meta?: ReactNode;
  /** Tabs or filters under the header. */
  children?: ReactNode;
  className?: string;
}

/** Page title block: optional back button, Fraunces title, subtitle, actions. */
export function PageHeader({ title, subtitle, eyebrow, actions, back, meta, children, className }: PageHeaderProps) {
  const t = useT();
  const backLabel = back?.label ?? t('ui.back');
  const backClass =
    'group/back -ml-2 mb-2 inline-flex h-11 items-center gap-1.5 rounded-pill pr-3 pl-2 text-sm font-semibold text-muted transition-colors hover:text-fg';
  return (
    <header className={cn('mb-6 flex flex-col gap-4 sm:mb-8', className)}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          {back ? (
            back.href ? (
              <a href={back.href} onClick={back.onClick} className={backClass}>
                <ArrowLeft aria-hidden className="size-4.5 transition-transform group-hover/back:-translate-x-0.5" />
                {backLabel}
              </a>
            ) : (
              <button type="button" onClick={back.onClick} className={backClass}>
                <ArrowLeft aria-hidden className="size-4.5 transition-transform group-hover/back:-translate-x-0.5" />
                {backLabel}
              </button>
            )
          ) : null}
          {eyebrow ? (
            <div className="eyebrow mb-2 flex items-center gap-2.5 text-accent">
              <span aria-hidden className="h-px w-8 bg-[linear-gradient(90deg,var(--ias-primary),transparent)]" />
              {eyebrow}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="font-display text-title font-normal text-fg sm:text-[2.125rem]">{title}</h1>
            {meta}
          </div>
          {subtitle ? <p className="mt-1.5 max-w-2xl text-[0.9375rem] text-muted">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2.5 sm:shrink-0 sm:justify-end">{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}
