import { Link, useParams } from 'react-router';
import { Box, CalendarPlus, ClipboardCheck, Printer, ShieldCheck } from 'lucide-react';
import type { Refrigerant } from '@ias/shared';
import { EmptyState, EquipmentCard, QrCode, Skeleton, addressToString, buttonClasses, useFormatters, useT } from '@ias/ui';
import { useEquipment, usePortalMe } from '../../api/portal';
import { FindingCard } from '../../components/Findings';
import { Page, Section } from '../../components/Page';
import { PhotoGrid, type PhotoRef } from '../../components/Photos';
import { LoadError } from '../../components/QueryState';
import { useAppT } from '../../i18n';
import { homeModelAnchor } from '../../model3d/data';

export function EquipmentDetailScreen() {
  const { id } = useParams();
  const t = useAppT();
  const ui = useT();
  const f = useFormatters();
  const query = useEquipment(id);
  const me = usePortalMe();
  const commercial = me.data?.customer.type === 'commercial';

  if (query.isPending) {
    return (
      <Page backTo="/my-home" backLabel={t('nav.myHome')} title={<Skeleton className="h-9 w-56" />}>
        <Skeleton className="h-56 w-full rounded-xl" />
      </Page>
    );
  }
  if (query.isError) {
    return (
      <Page backTo="/my-home" backLabel={t('nav.myHome')} title={t('equipment.title')}>
        <LoadError error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      </Page>
    );
  }

  const { equipment: unit, property, visits, attachments } = query.data;
  const typeLabel = ui(`equipment.type.${unit.type}`);
  const photoOf = (attachmentId: string): PhotoRef | null => {
    const a = attachments.find((x) => x.id === attachmentId);
    return a && a.contentType.startsWith('image/') ? { id: a.id, path: a.filePath, caption: a.caption, createdAt: a.createdAt } : null;
  };
  const shownInVisits = new Set(visits.flatMap((v) => v.attachmentIds));
  const otherPhotos = attachments
    .filter((a) => !shownInVisits.has(a.id) && a.contentType.startsWith('image/'))
    .map((a) => ({ id: a.id, path: a.filePath, caption: a.caption, createdAt: a.createdAt }));
  const warrantyEnded = unit.warrantyExpires ? Date.parse(unit.warrantyExpires) < Date.now() : false;

  return (
    <Page
      backTo="/my-home"
      backLabel={t('nav.myHome')}
      eyebrow={property.label || property.line1}
      title={unit.name ?? typeLabel}
      subtitle={addressToString(property)}
      actions={
        <Link
          to={`/request?property=${property.id}&equipment=${unit.id}`}
          className={buttonClasses({})}
        >
          <CalendarPlus aria-hidden />
          {t('equipment.requestService')}
        </Link>
      }
    >
      <div className="grid gap-8 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-start">
        <div className="flex flex-col gap-3 lg:sticky lg:top-24">
          <EquipmentCard
            type={unit.type}
            name={unit.name ?? undefined}
            brand={unit.brand}
            model={unit.model}
            serial={unit.serial}
            tonnage={unit.tonnage}
            refrigerant={unit.refrigerant as Refrigerant | null}
            filterSize={unit.filterSize}
            installedOn={unit.installDate}
            location={unit.location}
            status={unit.status}
            lastServiceOn={visits[0]?.completedAt ?? null}
          />
          {unit.seer || unit.warrantyExpires ? (
            <dl className="grid grid-cols-2 gap-3">
              {unit.seer ? (
                <div className="rounded-lg border border-border bg-surface-1 px-3.5 py-2.5">
                  <dt className="text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">{t('equipment.seer')}</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-fg">{t('equipment.seerValue', { value: unit.seer })}</dd>
                </div>
              ) : null}
              {unit.warrantyExpires ? (
                <div className="rounded-lg border border-border bg-surface-1 px-3.5 py-2.5">
                  <dt className="flex items-center gap-1 text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">
                    <ShieldCheck aria-hidden className="size-3.5" />
                    {t('equipment.warranty')}
                  </dt>
                  <dd className={warrantyEnded ? 'mt-0.5 text-sm font-semibold text-muted' : 'mt-0.5 text-sm font-semibold text-success'}>
                    {warrantyEnded
                      ? t('equipment.warrantyExpired', { date: f.date(unit.warrantyExpires, 'medium') })
                      : f.date(unit.warrantyExpires, 'medium')}
                  </dd>
                </div>
              ) : null}
            </dl>
          ) : null}
          <Link to={`/my-home#${homeModelAnchor(property.id)}`} className={buttonClasses({ variant: 'outline', fullWidth: true })}>
            <Box aria-hidden />
            {commercial ? t('model3d.seeInBuilding') : t('model3d.seeInHome')}
          </Link>
          {query.data.qrUrl ? (
            <section aria-labelledby="unit-qr-title" className="flex items-center gap-4 rounded-xl border border-border bg-surface-1 p-4">
              <QrCode value={query.data.qrUrl} label={t('qr.alt')} size={88} className="rounded-md p-0.5" />
              <div className="min-w-0 flex-1">
                <h2 id="unit-qr-title" className="font-sans text-[0.9375rem] font-bold tracking-normal text-fg">
                  {t('qr.title')}
                </h2>
                <p className="mt-0.5 text-caption leading-snug text-muted">{t('qr.body')}</p>
                <Link
                  to={`/equipment/${unit.id}/sticker`}
                  className="mt-1 -ml-1 inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 text-sm font-semibold text-primary hover:underline"
                >
                  <Printer aria-hidden className="size-4" />
                  {t('qr.print')}
                </Link>
              </div>
            </section>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-8">
          <Section title={t('equipment.history')} id="history">
            {visits.length === 0 ? (
              <div className="rounded-xl border border-border bg-surface-1">
                <EmptyState size="sm" icon={ClipboardCheck} title={t('equipment.history.empty.title')} description={t('equipment.history.empty.body')} />
              </div>
            ) : (
              <ol className="flex flex-col gap-5">
                {visits.map((visit) => {
                  const photos = visit.attachmentIds.map(photoOf).filter((p): p is PhotoRef => p !== null);
                  return (
                    <li key={visit.jobId} className="flex flex-col gap-3 rounded-xl border border-border bg-surface-1/60 p-4 sm:p-5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="font-display text-[1.1875rem] font-normal text-fg">
                          {t(`jobType.${visit.type}`)}
                          {visit.completedAt ? <span className="text-muted"> · {f.date(visit.completedAt, 'medium')}</span> : null}
                        </h3>
                        <Link to={`/visits/${visit.jobId}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline">
                          J-{visit.number}
                        </Link>
                      </div>
                      {visit.workSummary ? <p className="text-[0.9375rem] leading-relaxed text-muted">{visit.workSummary}</p> : null}
                      {visit.findings.map((finding) => (
                        <FindingCard key={finding.id} finding={finding} title={t('visit.findings')} />
                      ))}
                      <PhotoGrid photos={photos} />
                    </li>
                  );
                })}
              </ol>
            )}
          </Section>

          {otherPhotos.length ? (
            <Section title={t('equipment.photos')} id="photos">
              <PhotoGrid photos={otherPhotos} />
            </Section>
          ) : null}
        </div>
      </div>
    </Page>
  );
}
