import { useId, type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { cn } from '../lib/cn';
import { renderIcon, type IconLike } from '../lib/icon';
import { tileClass, type TileTone } from '../lib/tones';
import { useT } from '../providers/I18nProvider';
import { useFormatters } from '../providers/useFormatters';
import { Skeleton } from './Skeleton';

export interface StatDelta {
  /** Change as a fraction: 0.12 = +12%. */
  value: number;
  /** Named comparison period: "last week". */
  period?: string;
  /** Which direction is good news. Default "up". Colors follow direction × goodness. */
  goodDirection?: 'up' | 'down';
}

export interface StatCardProps {
  /** Sentence case, no trailing colon: "Unpaid invoices". */
  label: ReactNode;
  value: ReactNode;
  icon?: IconLike;
  iconTone?: TileTone;
  delta?: StatDelta;
  /** Up to ~12 points; the last one is the current period. */
  sparkline?: number[];
  hint?: ReactNode;
  loading?: boolean;
  /** Makes the whole card a link/button. */
  href?: string;
  onClick?: () => void;
  className?: string;
}

/** KPI tile: label, big value, optional delta vs a named period and a sparkline. */
export function StatCard({
  label,
  value,
  icon,
  iconTone = 'ice',
  delta,
  sparkline,
  hint,
  loading,
  href,
  onClick,
  className,
}: StatCardProps) {
  const t = useT();
  const f = useFormatters();
  const interactive = Boolean(href || onClick);

  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="text-sm leading-snug font-medium text-muted">{label}</span>
        {icon ? (
          <span className={cn('grid size-9 shrink-0 place-items-center rounded-[11px] [&_svg]:size-[18px]', tileClass[iconTone])}>
            {renderIcon(icon, { strokeWidth: 2.1 })}
          </span>
        ) : null}
      </div>
      <div className="mt-auto flex items-end justify-between gap-3 pt-2">
        {loading ? (
          <Skeleton className="h-9 w-32" />
        ) : (
          <div className="min-w-0 truncate text-[1.5rem] leading-tight font-semibold tracking-[-0.02em] text-fg tabular-nums @[13rem]:text-[1.875rem]">
            {value}
          </div>
        )}
        {sparkline && sparkline.length > 1 && !loading ? (
          <Sparkline
            values={sparkline}
            label={t('stat.trend', { count: sparkline.length })}
            className="mb-1 hidden @[13rem]:block"
          />
        ) : null}
      </div>
      {(delta || hint) && !loading ? (
        <div className="mt-2 flex min-w-0 flex-col gap-1">
          {delta ? <DeltaChip delta={delta} format={(v) => f.percent(Math.abs(v), 1)} t={t} /> : null}
          {hint ? <span className="truncate text-caption text-subtle">{hint}</span> : null}
        </div>
      ) : null}
    </>
  );

  const classes = cn(
    '@container relative flex flex-col overflow-hidden rounded-xl border border-border bg-surface-1 p-4 shadow-card sm:p-5',
    interactive &&
      'text-left transition-[transform,box-shadow,border-color] duration-300 ease-out-expo hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-glow-ice',
    className,
  );

  if (href)
    return (
      <a href={href} className={classes}>
        {body}
      </a>
    );
  if (onClick)
    return (
      <button type="button" onClick={onClick} className={classes}>
        {body}
      </button>
    );
  return <div className={classes}>{body}</div>;
}

function DeltaChip({
  delta,
  format,
  t,
}: {
  delta: StatDelta;
  format: (v: number) => string;
  t: ReturnType<typeof useT>;
}) {
  const dir = delta.value > 0.0005 ? 'up' : delta.value < -0.0005 ? 'down' : 'flat';
  const good = dir === 'flat' ? null : dir === (delta.goodDirection ?? 'up');
  const Icon = dir === 'up' ? ArrowUpRight : dir === 'down' ? ArrowDownRight : Minus;
  const formatted = format(delta.value);
  const spoken = dir === 'up' ? t('stat.up', { value: formatted }) : dir === 'down' ? t('stat.down', { value: formatted }) : formatted;
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-caption whitespace-nowrap">
      <span
        className={cn(
          'inline-flex items-center gap-0.5 rounded-pill px-1.5 py-0.5 font-semibold tabular-nums',
          good === null ? 'bg-neutral/12 text-neutral' : good ? 'bg-success/12 text-success' : 'bg-danger/12 text-danger',
        )}
      >
        <Icon aria-hidden className="size-3.5" strokeWidth={2.6} />
        <span className="visually-hidden">{spoken}</span>
        <span aria-hidden>{formatted}</span>
      </span>
      {delta.period ? <span className="truncate text-subtle">{t('stat.vs', { period: delta.period })}</span> : null}
    </span>
  );
}

/** Tiny trend line: de-emphasized history, current period in the accent color. */
export function Sparkline({
  values,
  label,
  width = 96,
  height = 32,
  className,
}: {
  values: number[];
  label?: string;
  width?: number;
  height?: number;
  className?: string;
}) {
  const id = useId();
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const pad = 3;
  const pts = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (width - pad * 2);
    const y = pad + (1 - (v - min) / range) * (height - pad * 2);
    return [x, y] as const;
  });
  const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1]!;
  const prev = pts[pts.length - 2]!;
  const area = `${line} L${last[0].toFixed(1)} ${height} L${pts[0]![0].toFixed(1)} ${height} Z`;
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      className={cn('shrink-0 overflow-visible', className)}
    >
      <defs>
        <linearGradient id={`${id}-fill`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="var(--ias-primary)" stopOpacity="0.18" />
          <stop offset="100%" stopColor="var(--ias-primary)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${id}-fill)`} />
      <path d={line} fill="none" stroke="var(--ias-subtle)" strokeOpacity="0.7" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <path
        d={`M${prev[0].toFixed(1)} ${prev[1].toFixed(1)} L${last[0].toFixed(1)} ${last[1].toFixed(1)}`}
        stroke="var(--ias-primary)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx={last[0]} cy={last[1]} r="4" fill="var(--ias-primary)" stroke="var(--ias-surface-1)" strokeWidth="2" />
    </svg>
  );
}
