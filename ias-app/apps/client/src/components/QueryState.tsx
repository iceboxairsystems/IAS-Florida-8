import { ErrorState, Skeleton, cn, useFormatters } from '@ias/ui';
import { ApiError } from '../lib/api';
import { COMPANY } from '../lib/config';
import { useAppT } from '../i18n';

/** Turns any error into a sentence that is safe and useful to show. */
export function useErrorMessage() {
  const t = useAppT();
  const f = useFormatters();
  return (error: unknown): string => {
    if (error instanceof ApiError) {
      if (error.status === 0) return t('common.error.offline');
      if (error.status === 404) return t('common.error.notFound');
      if (error.status >= 500) return t('common.error.generic', { phone: f.phone(COMPANY.phone) });
      return error.message;
    }
    return t('common.error.generic', { phone: f.phone(COMPANY.phone) });
  };
}

/** Full-width error with a retry button. `missingTitle` names what wasn't found ("We can't find this visit"). */
export function LoadError({
  error,
  onRetry,
  retrying,
  className,
  missingTitle,
}: {
  error: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
  missingTitle?: string;
}) {
  const t = useAppT();
  const message = useErrorMessage();
  // Trying again can't help when the record isn't there (or isn't this account's). A 400 on a
  // detail link means the id itself is malformed (a mistyped or truncated link): same thing.
  const missing = error instanceof ApiError && (error.status === 404 || error.status === 403 || error.status === 400);
  return (
    <ErrorState
      className={className}
      title={missing ? (missingTitle ?? t('common.notFound.title')) : t('common.error.title')}
      // A missing record gets the plain sentence, never the server's validation wording.
      description={missing ? t('common.error.notFound') : message(error)}
      onRetry={missing ? undefined : onRetry}
      retrying={retrying}
    />
  );
}

/** Placeholder cards while a list loads. */
export function CardSkeletons({ count = 3, className, itemClassName = 'h-28' }: { count?: number; className?: string; itemClassName?: string }) {
  return (
    <div className={cn('flex flex-col gap-3', className)} aria-busy="true" aria-live="polite">
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className={cn('w-full rounded-xl', itemClassName)} />
      ))}
    </div>
  );
}
