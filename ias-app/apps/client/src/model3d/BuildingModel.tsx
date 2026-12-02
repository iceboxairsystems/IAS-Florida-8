import { useEffect, useId, useMemo, useRef } from 'react';
import { Link, useNavigate } from 'react-router';
import { ChevronRight } from 'lucide-react';
import type { PortalPropertyDto } from '@ias/shared';
import { cn, useT } from '@ias/ui';
import { useAppT } from '../i18n';
import { buildModel3dData, homeModelAnchor, typeById, type ConditionLabels } from './data';
import { LAMP, mountModel3d } from './model3d';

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
  const data = useMemo(() => {
    const types = typeById(property);
    return buildModel3dData(property.model3d, labels, (id) => {
      const type = types.get(id);
      return type ? ui(`equipment.type.${type}`) : t('equipment.title');
    });
  }, [property, labels, ui, t]);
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
      <div className="stage">
        <canvas ref={canvasRef} role="img" aria-label={aria} />
      </div>
      <p className="text-center text-sm text-muted">{t('model3d.hint')}</p>
      {legend ? (
        count ? (
          <ul aria-label={t('model3d.units', { place })} className="mt-1 flex flex-col divide-y divide-border rounded-xl border border-border bg-surface-1/70">
            {data.units.map((unit) => (
              <li key={unit.id}>
                <Link
                  to={unit.url}
                  className="group flex min-h-12 items-center gap-3 px-3.5 py-2 text-sm hover:bg-surface-2/60 focus-visible:bg-surface-2/60"
                >
                  <span
                    aria-hidden
                    className="size-3 shrink-0 rounded-full ring-2 ring-white/70"
                    style={{ background: LAMP[unit.condition] ?? LAMP[''] }}
                  />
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
