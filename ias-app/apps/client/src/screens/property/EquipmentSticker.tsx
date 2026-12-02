import { Link, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { ErrorState, Skeleton, StickerPrintView, useFormatters, useT } from '@ias/ui';
import { useEquipment } from '../../api/portal';
import { LoadError } from '../../components/QueryState';
import { COMPANY } from '../../lib/config';
import { useAppT } from '../../i18n';

/** Print the QR sticker of one of the customer's units (to replace a lost or faded one). */
export function EquipmentStickerScreen() {
  const { id = '' } = useParams();
  const t = useAppT();
  const ui = useT();
  const f = useFormatters();
  const query = useEquipment(id);
  const back = (
    <Link to={`/equipment/${id}`} className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-pill pr-3 pl-2 text-sm font-semibold text-muted hover:text-fg">
      <ArrowLeft aria-hidden className="size-4.5" />
      {t('qr.back')}
    </Link>
  );

  if (query.isPending) {
    return (
      <div className="mx-auto flex min-h-dvh max-w-5xl flex-col gap-4 bg-bg px-4 pt-8">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="mx-auto size-72 rounded-lg" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="mx-auto min-h-dvh max-w-2xl bg-bg px-4 pt-8">
        {back}
        <LoadError error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      </div>
    );
  }
  const { equipment: unit, qrUrl } = query.data;
  if (!qrUrl) {
    return (
      <div className="mx-auto min-h-dvh max-w-2xl bg-bg px-4 pt-8">
        {back}
        <ErrorState title={t('common.notFound.title')} description={t('common.error.notFound')} />
      </div>
    );
  }
  const title = unit.name ?? ui(`equipment.type.${unit.type}`);
  return (
    <StickerPrintView
      back={back}
      title={`${t('qr.printTitle')} · ${title}`}
      defaultLayout="sheet"
      phone={f.phone(COMPANY.phone)}
      stickers={[{ id: unit.id, url: qrUrl, title, detail: [unit.brand, unit.model].filter(Boolean).join(' ') || null }]}
    />
  );
}
