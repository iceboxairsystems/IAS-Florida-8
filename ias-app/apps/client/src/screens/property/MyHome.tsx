import { useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Building2, House, MapPin, Plus, Wrench } from 'lucide-react';
import type { PortalPropertyDto, Refrigerant } from '@ias/shared';
import { Badge, EmptyState, EquipmentCard, addressToString, buttonClasses } from '@ias/ui';
import { usePortalMe, useProperties } from '../../api/portal';
import { IconTile } from '../../components/IconTile';
import { Page } from '../../components/Page';
import { CardSkeletons, LoadError } from '../../components/QueryState';
import { useAppT } from '../../i18n';
import { BuildingModel } from '../../model3d/BuildingModel';

export function MyHomeScreen() {
  const t = useAppT();
  const me = usePortalMe();
  const properties = useProperties();
  const commercial = me.data?.customer.type === 'commercial';
  const { hash } = useLocation();
  const loaded = Boolean(properties.data);

  // "See it in your home" links here with #home-<property id>: scroll to that drawing once it's there.
  useEffect(() => {
    if (!loaded || !hash) return;
    // The whole place (its name and address above the drawing), not just the canvas.
    const drawing = document.getElementById(decodeURIComponent(hash.slice(1)));
    const target = drawing?.closest('[data-property]') ?? drawing;
    if (!target) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }, [loaded, hash]);

  return (
    <Page
      width="wide"
      title={commercial ? t('myHome.titleCommercial') : t('myHome.title')}
      subtitle={t('myHome.subtitle')}
      actions={
        <Link to="/my-home/new" className={buttonClasses({ variant: 'outline' })}>
          <Plus aria-hidden />
          {t('myHome.addAddress')}
        </Link>
      }
    >
      {properties.isPending ? (
        <CardSkeletons count={2} itemClassName="h-56" />
      ) : properties.isError ? (
        <LoadError error={properties.error} onRetry={() => void properties.refetch()} retrying={properties.isFetching} />
      ) : properties.data.length === 0 ? (
        <EmptyState
          icon={MapPin}
          title={t('myHome.empty.title')}
          description={t('myHome.empty.body')}
          action={
            <Link to="/my-home/new" className={buttonClasses({})}>
              {t('myHome.addAddress')}
            </Link>
          }
        />
      ) : (
        <div className="flex flex-col gap-10">
          {properties.data.map((property) => (
            <PropertySection key={property.id} property={property} commercial={commercial} />
          ))}
        </div>
      )}
    </Page>
  );
}

function PropertySection({ property, commercial }: { property: PortalPropertyDto; commercial: boolean }) {
  const t = useAppT();
  const navigate = useNavigate();
  const active = property.equipment.filter((e) => e.status === 'active');
  const retired = property.equipment.filter((e) => e.status !== 'active');
  const headingId = `property-${property.id}`;

  return (
    <section aria-labelledby={headingId} data-property={property.id} className="flex scroll-mt-20 flex-col gap-4">
      <header className="flex items-center gap-3.5 rounded-xl border border-border bg-surface-1/70 p-4 shadow-card backdrop-blur">
        <IconTile tone="mint">{commercial ? <Building2 aria-hidden /> : <House aria-hidden />}</IconTile>
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="truncate font-display text-heading font-normal text-fg">
            {property.label || property.line1}
          </h2>
          <p className="truncate text-sm text-muted">{addressToString(property)}</p>
        </div>
        <div className="hidden shrink-0 flex-col items-end gap-1 sm:flex">
          {property.isBilling ? <Badge size="sm">{t('myHome.billing')}</Badge> : null}
          <span className="text-caption text-subtle">
            {active.length === 1 ? t('myHome.equipmentOne') : t('myHome.equipmentCount', { count: active.length })}
          </span>
        </div>
      </header>

      <BuildingModel property={property} legend={active.length > 0} />

      {active.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong/60 px-4">
          <EmptyState size="sm" icon={Wrench} title={t('myHome.noEquipment.title')} description={t('myHome.noEquipment.body')} />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {active.map((unit) => (
            <EquipmentCard
              key={unit.id}
              type={unit.type}
              name={unit.name ?? undefined}
              brand={unit.brand}
              model={unit.model}
              tonnage={unit.tonnage}
              refrigerant={unit.refrigerant as Refrigerant | null}
              filterSize={unit.filterSize}
              installedOn={unit.installDate}
              location={unit.location}
              onClick={() => navigate(`/equipment/${unit.id}`)}
            />
          ))}
        </div>
      )}

      {retired.length ? (
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center text-sm font-semibold text-muted [&::-webkit-details-marker]:hidden">
            {t('myHome.retired')} ({retired.length})
          </summary>
          <div className="mt-3 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {retired.map((unit) => (
              <EquipmentCard
                key={unit.id}
                type={unit.type}
                name={unit.name ?? undefined}
                brand={unit.brand}
                model={unit.model}
                installedOn={unit.installDate}
                status="retired"
                onClick={() => navigate(`/equipment/${unit.id}`)}
              />
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}
