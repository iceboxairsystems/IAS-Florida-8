/**
 * Tiny chart pieces built with CSS and SVG (no chart library): horizontal bar
 * lists and a donut. Colors come from the design tokens, so both themes work.
 */
import type { ReactNode } from 'react';
import { cn } from '@ias/ui';

export type ChartTone = 'primary' | 'accent' | 'success' | 'violet' | 'warning' | 'info' | 'danger' | 'neutral';

const BAR: Record<ChartTone, string> = {
  primary: 'bg-primary',
  accent: 'bg-accent',
  success: 'bg-success',
  violet: 'bg-violet',
  warning: 'bg-warning',
  info: 'bg-info',
  danger: 'bg-danger',
  neutral: 'bg-neutral',
};
const STROKE: Record<ChartTone, string> = {
  primary: 'stroke-primary',
  accent: 'stroke-accent',
  success: 'stroke-success',
  violet: 'stroke-violet',
  warning: 'stroke-warning',
  info: 'stroke-info',
  danger: 'stroke-danger',
  neutral: 'stroke-neutral',
};
export const TONE_DOT = BAR;
export const SERIES: ChartTone[] = ['primary', 'accent', 'success', 'violet', 'warning', 'info', 'danger', 'neutral'];

export interface BarDatum {
  id: string;
  label: ReactNode;
  value: number;
  /** Text shown at the end of the bar (formatted value). */
  display: ReactNode;
  tone?: ChartTone;
  /** Optional custom color (e.g. a technician's calendar color). */
  color?: string;
  sub?: ReactNode;
}

/** Labeled horizontal bars, scaled to the largest value. */
export function BarList({ data, empty, className }: { data: BarDatum[]; empty?: ReactNode; className?: string }) {
  const max = Math.max(0, ...data.map((d) => d.value));
  if (!data.length || max === 0) return <div className="py-6 text-center text-sm text-muted">{empty}</div>;
  return (
    <ul className={cn('grid gap-3', className)}>
      {data.map((d, i) => (
        <li key={d.id} className="grid gap-1">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate font-medium">{d.label}</span>
            <span className="shrink-0 font-semibold tabular-nums">{d.display}</span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-pill bg-surface-3/70">
            <div
              className={cn('h-full rounded-pill transition-[width] duration-500 ease-out-expo', !d.color && BAR[d.tone ?? SERIES[i % SERIES.length]!])}
              style={{ width: `${Math.max(2, (d.value / max) * 100)}%`, ...(d.color ? { backgroundColor: d.color } : {}) }}
            />
          </div>
          {d.sub ? <div className="text-caption text-subtle">{d.sub}</div> : null}
        </li>
      ))}
    </ul>
  );
}

export interface DonutDatum {
  id: string;
  label: ReactNode;
  value: number;
  display?: ReactNode;
  tone: ChartTone;
}

/** Donut with a center label and a legend. Accessible name via `label`. */
export function Donut({
  data,
  label,
  center,
  centerSub,
  size = 176,
}: {
  data: DonutDatum[];
  label: string;
  center: ReactNode;
  centerSub?: ReactNode;
  size?: number;
}) {
  const total = data.reduce((s, d) => s + Math.max(0, d.value), 0);
  const r = 42;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={label} className="-rotate-90">
          <circle cx="50" cy="50" r={r} fill="none" strokeWidth="12" className="stroke-surface-3/70" />
          {total > 0
            ? data.map((d) => {
                const len = (Math.max(0, d.value) / total) * c;
                const seg = (
                  <circle
                    key={d.id}
                    cx="50"
                    cy="50"
                    r={r}
                    fill="none"
                    strokeWidth="12"
                    strokeDasharray={`${Math.max(0, len - 1)} ${c}`}
                    strokeDashoffset={-offset}
                    strokeLinecap="butt"
                    className={STROKE[d.tone]}
                  />
                );
                offset += len;
                return seg;
              })
            : null}
        </svg>
        <div className="absolute inset-0 grid place-items-center text-center">
          <div>
            <div className="font-display text-xl leading-none tabular-nums">{center}</div>
            {centerSub ? <div className="mt-1 text-caption text-subtle">{centerSub}</div> : null}
          </div>
        </div>
      </div>
      <ul className="grid w-full gap-2 text-sm">
        {data.map((d) => (
          <li key={d.id} className="flex items-center gap-2.5">
            <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', BAR[d.tone])} />
            <span className="min-w-0 flex-1 truncate text-muted">{d.label}</span>
            <span className="font-semibold tabular-nums">{d.display ?? d.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
