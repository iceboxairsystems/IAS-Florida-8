/**
 * Staff landing for a scanned equipment sticker (`/q/<token>`, the same path the customer app
 * prints on the sticker). A signed-in technician lands on today's job at that address; the
 * office lands on the customer. Signed-out people are sent to sign in first (RequireAuth).
 */
import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { CalendarCheck2, QrCode, SearchX, Sun, UserRound } from 'lucide-react';
import { formatQrToken, normalizeQrToken, type QrLookupDto } from '@ias/shared';
import { Card, EmptyState, PageHeader, Skeleton } from '@ias/ui';
import { useWho } from '../../auth/AuthProvider';
import { hasPermission, homePathFor } from '../../auth/logic';
import { LinkButton } from '../../components/LinkButton';
import { useMyJobs } from '../../features/field/api';
import { ApiError, api } from '../../lib/api';
import { todayLocal } from '../../lib/time';
import { usePageTitle } from '../../lib/title';
import { useAppT } from '../../i18n';

export function QrLandingPage() {
  const { token = '' } = useParams();
  const t = useAppT();
  const who = useWho();
  usePageTitle(t('qrLanding.title'));
  const normalized = normalizeQrToken(token);
  const lookup = useQuery({
    queryKey: ['qr', 'lookup', normalized],
    queryFn: () => api.get<QrLookupDto>(`/team/qr/${normalized}`),
    enabled: Boolean(normalized),
    retry: false,
  });
  const today = todayLocal();
  const myJobs = useMyJobs(today);
  const home = homePathFor(who.role);
  const office = hasPermission(who, 'customers.read');

  const header = <PageHeader eyebrow={normalized ? formatQrToken(normalized) : undefined} title={t('qrLanding.title')} subtitle={t('qrLanding.subtitle')} />;

  if (!normalized)
    return (
      <>
        {header}
        <Card>
          <EmptyState
            icon={SearchX}
            title={t('qrLanding.invalid')}
            description={t('qrLanding.invalidBody', { token })}
            action={<LinkButton to={home}>{t('common.goHome')}</LinkButton>}
          />
        </Card>
      </>
    );
  if (lookup.isPending)
    return (
      <>
        {header}
        <Skeleton className="h-64 w-full rounded-xl" />
      </>
    );
  if (lookup.isError) {
    const forbidden = lookup.error instanceof ApiError && lookup.error.status === 403;
    return (
      <>
        {header}
        <Card>
          <EmptyState
            icon={SearchX}
            title={forbidden ? t('common.noAccess') : t('qrLanding.notFound')}
            description={forbidden ? t('common.noAccessBody') : t('qrLanding.notFoundBody')}
            action={<LinkButton to={home}>{t('common.goHome')}</LinkButton>}
          />
        </Card>
      </>
    );
  }

  const { propertyId, customerId, equipmentId } = lookup.data;
  // The technician's visit at this address today (the job page opens on its equipment tab).
  const job = (myJobs.data?.jobs ?? []).find((j) => j.property.id === propertyId && j.status !== 'canceled');
  return (
    <>
      {header}
      <Card>
        <EmptyState
          icon={QrCode}
          title={t('qrLanding.found')}
          description={
            job
              ? t('qrLanding.foundJob', { customer: job.customer.displayName, address: job.property.line1 })
              : office
                ? t('qrLanding.foundOffice')
                : myJobs.isPending
                  ? t('qrLanding.checkingDay')
                  : t('qrLanding.noJobToday')
          }
          action={
            job ? (
              <LinkButton to={`/field/jobs/${job.id}?tab=equipment&equipment=${equipmentId}`} size="lg" iconLeft={<CalendarCheck2 aria-hidden />}>
                {t('qrLanding.openJob', { number: job.displayNumber })}
              </LinkButton>
            ) : office ? (
              <LinkButton to={`/customers/${customerId}`} size="lg" iconLeft={<UserRound aria-hidden />}>
                {t('qrLanding.openCustomer')}
              </LinkButton>
            ) : (
              <LinkButton to="/field" size="lg" iconLeft={<Sun aria-hidden />}>
                {t('qrLanding.myDay')}
              </LinkButton>
            )
          }
          secondaryAction={
            job && office ? (
              <LinkButton to={`/customers/${customerId}`} variant="ghost" iconLeft={<UserRound aria-hidden />}>
                {t('qrLanding.openCustomer')}
              </LinkButton>
            ) : undefined
          }
        />
      </Card>
    </>
  );
}
