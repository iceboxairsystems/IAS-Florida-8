import type { ReactNode } from 'react';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import { cn } from '../lib/cn';
import { renderIcon, type IconLike } from '../lib/icon';
import { useT } from '../providers/I18nProvider';
import { Button } from './Button';

export interface EmptyStateProps {
  icon?: IconLike;
  title: ReactNode;
  description?: ReactNode;
  /** Buttons (primary first). */
  action?: ReactNode;
  secondaryAction?: ReactNode;
  size?: 'sm' | 'md';
  className?: string;
}

/** Friendly "nothing here yet" block with an ice-glow icon and a next step. */
export function EmptyState({ icon, title, description, action, secondaryAction, size = 'md', className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center text-center',
        size === 'md' ? 'gap-4 px-6 py-12' : 'gap-3 px-4 py-8',
        className,
      )}
    >
      {icon ? (
        <span className="relative grid place-items-center">
          <span aria-hidden className="absolute size-24 rounded-full bg-primary/14 blur-2xl" />
          <span
            className={cn(
              'relative grid place-items-center rounded-2xl border border-primary/25 bg-surface-2 text-primary shadow-glow-ice',
              size === 'md' ? 'size-16 [&_svg]:size-7' : 'size-12 [&_svg]:size-6',
            )}
          >
            {renderIcon(icon, { strokeWidth: 1.6 })}
          </span>
        </span>
      ) : null}
      <div className="flex max-w-sm flex-col gap-1.5">
        <h3 className={cn('font-display font-normal text-fg', size === 'md' ? 'text-[1.375rem]' : 'text-lg')}>{title}</h3>
        {description ? <p className="text-sm leading-relaxed text-muted">{description}</p> : null}
      </div>
      {action || secondaryAction ? (
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2.5">
          {action}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  );
}

export interface ErrorStateProps {
  title?: ReactNode;
  description?: ReactNode;
  onRetry?: () => void;
  retrying?: boolean;
  /** Technical detail (request id…), shown small. */
  detail?: ReactNode;
  size?: 'sm' | 'md';
  className?: string;
}

/** Load failure with a retry button. */
export function ErrorState({ title, description, onRetry, retrying, detail, size = 'md', className }: ErrorStateProps) {
  const t = useT();
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center text-center',
        size === 'md' ? 'gap-4 px-6 py-12' : 'gap-3 px-4 py-8',
        className,
      )}
    >
      <span
        className={cn(
          'grid place-items-center rounded-2xl border border-danger/30 bg-danger/10 text-danger',
          size === 'md' ? 'size-16 [&_svg]:size-7' : 'size-12 [&_svg]:size-6',
        )}
      >
        <TriangleAlert aria-hidden strokeWidth={1.7} />
      </span>
      <div className="flex max-w-sm flex-col gap-1.5">
        <h3 className={cn('font-display font-normal text-fg', size === 'md' ? 'text-[1.375rem]' : 'text-lg')}>
          {title ?? t('ui.errorTitle')}
        </h3>
        <p className="text-sm leading-relaxed text-muted">{description ?? t('ui.errorDescription')}</p>
        {detail ? <p className="font-mono text-[0.6875rem] text-subtle">{detail}</p> : null}
      </div>
      {onRetry ? (
        <Button variant="outline" onClick={onRetry} loading={retrying} iconLeft={renderIcon(RefreshCw)}>
          {retrying ? t('ui.retrying') : t('ui.retry')}
        </Button>
      ) : null}
    </div>
  );
}
