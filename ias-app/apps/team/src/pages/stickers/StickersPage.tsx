import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { QrCode as QrIcon } from 'lucide-react';
import { EmptyState, ErrorState, Skeleton, StickerPrintView, useFormatters } from '@ias/ui';
import type { EquipmentQrDto } from '@ias/shared';
import { useStickerCodes } from '../../api/customers';
import { useWho } from '../../auth/AuthProvider';
import { safeRedirect } from '../../auth/logic';
import { BackLink } from '../../components/BackLink';
import { COMPANY_PHONE_E164 } from '../../lib/company';
import { errorMessage, isNotFound } from '../../lib/errors';
import { usePageTitle } from '../../lib/title';
import { useBack } from '../../lib/useBack';
import { NotFoundPage } from '../../shell/guards';
import { useAppT } from '../../i18n';

/**
 * Print view of equipment QR stickers: /stickers?equipment=<id> for one unit,
 * /stickers?property=<id> for every active unit at an address (a sheet).
 * Office: any unit. Technicians: units at addresses of their jobs (the API answers 404 otherwise).
 * `from` is where "Back" goes.
 */
export function StickersPage() {
  const t = useAppT();
  const f = useFormatters();
  const who = useWho();
  const [params] = useSearchParams();
  const equipmentId = params.get('equipment');
  const propertyId = equipmentId ? null : params.get('property');
  const from = who ? safeRedirect(params.get('from'), who.role) : '/';
  const back = useBack(from, t('qr.back'));
  const codes = useStickerCodes({ equipmentId, propertyId });
  usePageTitle(t('qr.title'));

  const unitTitle = (item: EquipmentQrDto) => item.equipment.name || t(`equipment.type.${item.equipment.type}`);
  const backLink = <BackLink {...back} />;
  const frame = (children: ReactNode) => (
    <div className="mx-auto min-h-dvh max-w-3xl bg-bg px-4 pt-6 sm:px-6">
      {backLink}
      {children}
    </div>
  );

  if (!equipmentId && !propertyId) {
    return frame(<EmptyState icon={QrIcon} title={t('qr.title')} description={t('qr.missing')} />);
  }
  if (codes.isError && isNotFound(codes.error)) return frame(<NotFoundPage />);
  if (codes.isError) {
    return frame(<ErrorState description={errorMessage(codes.error, t('common.errorRetry'))} onRetry={() => void codes.refetch()} retrying={codes.isFetching} />);
  }
  if (!codes.data) {
    return frame(
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="mx-auto mt-6 size-72 rounded-lg" />
      </div>,
    );
  }
  if (!codes.data.length) return frame(<EmptyState icon={QrIcon} title={t('qr.title')} description={t('qr.none')} />);

  const single = codes.data.length === 1 && equipmentId;
  return (
    <StickerPrintView
      back={backLink}
      title={single ? t('qr.titleOne', { name: unitTitle(codes.data[0]!) }) : t('qr.title')}
      defaultLayout={single ? 'label' : 'sheet'}
      phone={f.phone(COMPANY_PHONE_E164)}
      stickers={codes.data.map((item) => ({
        id: item.equipmentId,
        url: item.url,
        title: unitTitle(item),
        detail: [item.equipment.brand, item.equipment.model].filter(Boolean).join(' ') || null,
      }))}
    />
  );
}
