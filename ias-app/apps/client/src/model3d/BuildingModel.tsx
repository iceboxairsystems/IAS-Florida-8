import { useEffect, useId, useMemo, useRef } from 'react';
import { Link, useNavigate } from 'react-router';
import { ChevronRight } from 'lucide-react';
import type { PortalPropertyDto } from '@ias/shared';
import { cn, useT } from '@ias/ui';
import { UnitGlyph } from '../components/UnitGlyph';
import { useAppT } from '../i18n';
import { buildModel3dData, homeModelAnchor, typeById, type ConditionLabels } from './data';
import { mountModel3d } from './model3d';

export interface BuildingModelProps {
  property: PortalPropertyDto;
  /** Heading above the drawing (omit when the page already names the place). */
  title?: string;
  /** The list of units under the drawing (same links; for people who can't use the drawing). */
  legend?: boolean;
  className?: string;
}

/**
 * The owner's 3D drawing of a home or building (docs/model3d-kit/SPEC.md):
 * the canvas, the hint and a plain list of the units with their condition.
 * Dragging turns it; tapping a unit opens its page.
 */
export function BuildingModel({ property, title, legend = true, className }: BuildingModelProps) {
  const t = useAppT();
  const ui = useT();
  const navigate = useNavigate();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const headingId = useId();
  const place = property.label || property.line1;

  const labels: ConditionLabels = useMemo(
    () => ({
      good: t('model3d.condition.good'),
      watch: t('model3d.condition.watch'),
      repair: t('model3d.condition.repair'),
      '': t('model3d.condition.none'),
    }),
    [t],
  );
  const types = useMemo(() => typeById(property), [property]);
  const data = useMemo(() => {
    return buildModel3dData(property.model3d, labels, (id) => {
      const type = types.get(id);
      return type ? ui(`equipment.type.${type}`) : t('equipment.title');
    });
  }, [property, types, labels, ui, t]);
  // Same drawing, same canvas: refetches with identical data keep the current angle.
  const dataKey = JSON.stringify(data);
  const latest = useRef(data);
  latest.current = data;
  const open = useRef(navigate);
  open.current = navigate;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    return mountModel3d(canvas, latest.current, { onOpen: (url) => void open.current(url) });
  }, [dataKey]);

  const count = data.units.length;
  const aria =
    count === 0
      ? t('model3d.ariaNone', { place })
      : count === 1
        ? t('model3d.ariaOne', { place })
        : t('model3d.aria', { place, count });

  return (
    <section
      id={homeModelAnchor(property.id)}
      aria-labelledby={title ? headingId : undefined}
      aria-label={title ? undefined : place}
      className={cn('flex scroll-mt-24 flex-col gap-2', className)}
    >
      {title ? (
        <h2 id={headingId} className="font-display text-heading font-normal text-fg">
          {title}
        </h2>
      ) : null}
      <div className="stage surface-lift relative rounded-[18px] shadow-[0_30px_60px_-30px_rgb(14_165_233/0.45)]">
        <canvas ref={canvasRef} role="img" aria-label={aria} />
        <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[18px] ring-1 ring-white/10 ring-inset" />
      </div>
      <p className="text-center text-sm text-muted">{count ? t('model3d.hint') : t('model3d.hintNoUnits')}</p>
      {legend ? (
        count ? (
          <ul aria-label={t('model3d.units', { place })} className="surface-lift mt-1 flex flex-col divide-y divide-border rounded-xl border border-border bg-surface-1/70">
            {data.units.map((unit) => (
              <li key={unit.id}>
                <Link
                  to={unit.url}
                  className="group flex min-h-14 items-center gap-3 px-3.5 py-2 text-sm hover:bg-surface-2/60 focus-visible:bg-surface-2/60 active:bg-surface-2/80"
                >
                  <UnitGlyph type={types.get(String(unit.id)) ?? 'other'} condition={unit.condition} size={30} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-fg">{unit.name}</span>
                    {unit.where ? <span className="block truncate text-caption text-subtle">{unit.where}</span> : null}
                  </span>
                  <span className="shrink-0 text-right text-caption font-semibold text-muted">{unit.label}</span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-subtle transition-transform group-hover:translate-x-0.5" />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-center text-sm text-subtle">{t('model3d.noUnits')}</p>
        )
      ) : null}
    </section>
  );
}
