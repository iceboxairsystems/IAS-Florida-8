import type { ReactNode } from 'react';
import {
  AirVent,
  Box,
  Building2,
  Factory,
  Fan,
  Flame,
  Snowflake,
  Sparkles,
  Thermometer,
  ThermometerSun,
  TriangleAlert,
  Wind,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { EquipmentStatus, EquipmentType, Refrigerant } from '@ias/shared';
import { cn } from '../lib/cn';
import { toDate, type DateLike } from '../lib/datetime';
import { useT } from '../providers/I18nProvider';
import { useFormatters } from '../providers/useFormatters';
import { Badge } from './Badge';

export const EQUIPMENT_ICONS: Record<EquipmentType, LucideIcon> = {
  split_system: AirVent,
  package_unit: Box,
  heat_pump: ThermometerSun,
  mini_split: Wind,
  air_handler: Fan,
  condenser: Fan,
  furnace: Flame,
  fan_coil: Fan,
  ahu: Building2,
  chiller: Snowflake,
  cooling_tower: Factory,
  thermostat: Thermometer,
  air_quality: Sparkles,
  other: Wrench,
};

export interface EquipmentCardProps {
  type: EquipmentType;
  /** Custom name ("Main floor AC"); defaults to the type label. */
  name?: string;
  brand?: string | null;
  model?: string | null;
  serial?: string | null;
  tonnage?: number | null;
  refrigerant?: Refrigerant | null;
  filterSize?: string | null;
  installedOn?: DateLike | null;
  location?: string | null;
  status?: EquipmentStatus;
  lastServiceOn?: DateLike | null;
  photoUrl?: string | null;
  /** Buttons/links in the footer. */
  actions?: ReactNode;
  /** Makes the card a button (open equipment history). */
  onClick?: () => void;
  className?: string;
}

/** A customer's unit: type icon, brand/model, key specs (tonnage, refrigerant, filter, age). */
export function EquipmentCard({
  type,
  name,
  brand,
  model,
  serial,
  tonnage,
  refrigerant,
  filterSize,
  installedOn,
  location,
  status = 'active',
  lastServiceOn,
  photoUrl,
  actions,
  onClick,
  className,
}: EquipmentCardProps) {
  const t = useT();
  const f = useFormatters();
  const Icon = EQUIPMENT_ICONS[type] ?? Wrench;
  const typeLabel = t(`equipment.type.${type}`);
  const ageYears = installedOn ? Math.max(0, Math.floor((Date.now() - toDate(installedOn).getTime()) / (365.25 * 86_400_000))) : null;
  const retired = status === 'retired';

  const specs: { label: string; value: ReactNode; mono?: boolean }[] = [
    { label: t('equipment.tonnage'), value: tonnage ? t('equipment.tons', { value: f.number(tonnage) }) : null },
    { label: t('equipment.refrigerant'), value: refrigerant && refrigerant !== 'unknown' ? refrigerant : null },
    { label: t('equipment.filter'), value: filterSize, mono: true },
    {
      label: t('equipment.installed'),
      value: installedOn ? `${f.date(installedOn, 'medium')}${ageYears !== null ? ` · ${t('equipment.age', { years: ageYears })}` : ''}` : null,
    },
    { label: t('equipment.serial'), value: serial, mono: true },
    { label: t('equipment.lastService'), value: lastServiceOn ? f.date(lastServiceOn, 'medium') : null },
  ].filter((s) => s.value);

  const header = (
    <div className="flex items-start gap-3.5">
      {photoUrl ? (
        <img src={photoUrl} alt="" className="size-12 shrink-0 rounded-md object-cover ring-1 ring-border" />
      ) : (
        <span
          className={cn(
            'grid size-12 shrink-0 place-items-center rounded-[14px] [&_svg]:size-6',
            retired
              ? 'bg-surface-3 text-subtle'
              : 'bg-[linear-gradient(135deg,#7dd3fc,#0ea5e9)] text-[#03121f] shadow-[0_8px_24px_-8px_rgb(14_165_233/0.55)]',
          )}
        >
          <Icon aria-hidden strokeWidth={1.8} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="truncate font-sans text-base font-bold tracking-normal text-fg">{name ?? typeLabel}</h3>
          {retired ? <Badge size="sm">{t('equipment.retired')}</Badge> : null}
          {refrigerant === 'R-22' && !retired ? (
            <Badge size="sm" tone="warning" icon={TriangleAlert}>
              {t('equipment.r22')}
            </Badge>
          ) : null}
        </div>
        <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1 text-sm text-muted">
          <span className="min-w-0 truncate">{[brand, model].filter(Boolean).join(' · ') || t('equipment.unknown')}</span>
          {/* The type label wraps under a long brand/model on narrow phones instead of being cut off. */}
          {name ? <span className="shrink-0 text-subtle"> · {typeLabel}</span> : null}
        </p>
        {location ? <p className="truncate text-caption text-subtle">{location}</p> : null}
      </div>
    </div>
  );

  const body = (
    <>
      {header}
      {specs.length ? (
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-3.5 @[30rem]:grid-cols-3">
          {specs.map((spec) => (
            <div key={spec.label} className="min-w-0">
              <dt className="text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">{spec.label}</dt>
              <dd className={cn('mt-0.5 truncate text-sm font-medium text-fg', spec.mono && 'font-mono text-[0.8125rem]')}>
                {spec.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </>
  );

  const shell = cn(
    'relative block w-full rounded-xl border border-border bg-surface-1 p-4 text-left shadow-card sm:p-5',
    retired && 'opacity-75',
  );

  return (
    <article className={cn('@container flex flex-col', className)}>
      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          className={cn(shell, 'transition-[transform,box-shadow,border-color] duration-300 ease-out-expo hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-glow-ice', actions ? 'rounded-b-none' : '')}
        >
          {body}
        </button>
      ) : (
        <div className={cn(shell, actions ? 'rounded-b-none' : '')}>{body}</div>
      )}
      {actions ? (
        <div className="flex flex-wrap items-center gap-2 rounded-b-xl border border-t-0 border-border bg-surface-2/60 px-4 py-2.5 sm:px-5">
          {actions}
        </div>
      ) : null}
    </article>
  );
}
