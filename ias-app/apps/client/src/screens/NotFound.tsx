import { Link, isRouteErrorResponse, useRouteError } from 'react-router';
import { Compass, TriangleAlert } from 'lucide-react';
import { EmptyState, buttonClasses } from '@ias/ui';
import { useAppT } from '../i18n';
import { usePageTitle } from '../lib/title';

export function NotFoundScreen() {
  const t = useAppT();
  usePageTitle(t('common.notFound.title'));
  return (
    <EmptyState
      icon={Compass}
      title={t('common.notFound.title')}
      description={t('common.notFound.body')}
      action={
        <Link to="/" className={buttonClasses({})}>
          {t('common.goHome')}
        </Link>
      }
    />
  );
}

/** Shown when a screen crashes: friendly words, a way home, no stack traces. */
export function RouteError() {
  const t = useAppT();
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  usePageTitle(notFound ? t('common.notFound.title') : t('common.error.title'));
  if (!notFound) console.error(error);
  return (
    <div className="grid min-h-[60dvh] place-items-center px-4">
      <EmptyState
        icon={notFound ? Compass : TriangleAlert}
        title={notFound ? t('common.notFound.title') : t('common.error.title')}
        description={notFound ? t('common.notFound.body') : t('common.error.body')}
        action={
          <a href="/" className={buttonClasses({})}>
            {t('common.goHome')}
          </a>
        }
      />
    </div>
  );
}
