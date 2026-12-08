import type { ReactNode } from 'react';
import { MoneyText, cn, useFormatters, type MoneyTextProps } from '@ias/ui';
import { useCountUp } from '../../lib/countUp';

export interface CountUpProps {
  value: number;
  /** Turns the number shown into text ("$49", "2 visits"). */
  format: (value: number) => ReactNode;
  className?: string;
  duration?: number;
}

/** Any number that counts up to its value, with the final text laid out underneath so nothing shifts. */
export function CountUp({ value, format, className, duration }: CountUpProps) {
  const shown = useCountUp(value, { duration });
  return (
    <span className={cn('relative inline-grid align-baseline', className)}>
      <span className="visually-hidden">{format(value)}</span>
      <span aria-hidden className="invisible col-start-1 row-start-1">
        {format(value)}
      </span>
      <span aria-hidden className="col-start-1 row-start-1">
        {format(shown)}
      </span>
    </span>
  );
}

export interface AnimatedMoneyProps extends MoneyTextProps {
  /** Seconds for the count. Default 0.9. */
  duration?: number;
}

/**
 * An amount that counts up to its value. The final amount is laid out
 * invisibly underneath so nothing around it shifts while the digits change,
 * and screen readers only hear the final figure.
 */
export function AnimatedMoney({ cents, duration, className, ...props }: AnimatedMoneyProps) {
  const f = useFormatters();
  const shown = useCountUp(cents, { duration });
  return (
    <span className={cn('relative inline-grid align-baseline', className)}>
      <span className="visually-hidden">{f.money(cents)}</span>
      <MoneyText aria-hidden cents={cents} className="invisible col-start-1 row-start-1" {...props} />
      <MoneyText aria-hidden cents={shown} className="col-start-1 row-start-1" {...props} />
    </span>
  );
}
