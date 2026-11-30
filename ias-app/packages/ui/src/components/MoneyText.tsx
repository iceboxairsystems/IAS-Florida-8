import type { HTMLAttributes } from 'react';
import { cn } from '../lib/cn';
import { useT } from '../providers/I18nProvider';
import { useFormatters } from '../providers/useFormatters';
import { VisuallyHidden } from './primitives';

export type MoneyTone = 'auto' | 'default' | 'muted' | 'success' | 'danger' | 'accent';
export type MoneySize = 'sm' | 'md' | 'lg' | 'xl' | 'display';

export interface MoneyTextProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
  /** Integer cents. Negative amounts render as discounts: "−$10.59". */
  cents: number;
  /**
   * auto (default): negatives are discounts (green, minus sign); positives use the text color.
   * Other values force a color.
   */
  tone?: MoneyTone;
  size?: MoneySize;
  /** Always show "+" for positive amounts (e.g. adjustments). */
  showPlus?: boolean;
  /** Struck-through original price shown before the amount. */
  originalCents?: number;
  /** Bold weight. */
  strong?: boolean;
}

const sizeClass: Record<MoneySize, string> = {
  sm: 'text-caption',
  md: 'text-[0.9375rem]',
  lg: 'text-lg',
  xl: 'text-2xl tracking-tight',
  display: 'font-display text-[2.5rem] leading-none font-light tracking-[-0.03em]',
};

const toneClass: Record<Exclude<MoneyTone, 'auto'>, string> = {
  default: 'text-fg',
  muted: 'text-muted',
  success: 'text-success',
  danger: 'text-danger',
  accent: 'text-accent',
};

/** Formats integer cents with formatMoney (locale aware), tabular digits, discount styling. */
export function MoneyText({
  cents,
  tone = 'auto',
  size = 'md',
  showPlus,
  originalCents,
  strong,
  className,
  ...props
}: MoneyTextProps) {
  const f = useFormatters();
  const t = useT();
  const negative = cents < 0;
  const abs = f.money(Math.abs(cents));
  const sign = negative ? '−' : showPlus && cents > 0 ? '+' : '';
  const color = tone === 'auto' ? (negative ? 'text-success' : 'text-fg') : toneClass[tone];

  return (
    <span
      className={cn('inline-flex items-baseline gap-2 tabular-nums', sizeClass[size], strong && size !== 'display' && 'font-bold', className)}
      {...props}
    >
      {originalCents !== undefined && originalCents !== cents ? (
        <del className="text-[0.85em] font-normal text-subtle no-underline [text-decoration-line:line-through]">
          <VisuallyHidden>{t('ui.was')} </VisuallyHidden>
          {f.money(originalCents)}
        </del>
      ) : null}
      <span className={color} data-negative={negative || undefined}>
        {sign}
        {abs}
      </span>
    </span>
  );
}
