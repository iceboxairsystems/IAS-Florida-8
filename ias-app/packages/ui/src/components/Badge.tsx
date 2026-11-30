import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../lib/cn';
import { renderIcon, type IconLike } from '../lib/icon';
import { toneDot, toneOutline, toneSoft, toneSolid, type Tone } from '../lib/tones';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone;
  variant?: 'soft' | 'solid' | 'outline';
  size?: 'sm' | 'md';
  /** Colored dot before the text. `pulse` animates it (live states). */
  dot?: boolean | 'pulse';
  icon?: IconLike;
  children?: ReactNode;
}

export function Badge({
  tone = 'neutral',
  variant = 'soft',
  size = 'md',
  dot,
  icon,
  className,
  children,
  ...props
}: BadgeProps) {
  const palette = variant === 'solid' ? toneSolid : variant === 'outline' ? toneOutline : toneSoft;
  return (
    <span
      className={cn(
        'inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-pill border font-semibold whitespace-nowrap',
        size === 'md' ? 'h-6.5 px-2.5 text-caption' : 'h-5.5 px-2 text-[0.6875rem]',
        palette[tone],
        '[&_svg]:size-3.5',
        className,
      )}
      {...props}
    >
      {dot ? (
        <span
          aria-hidden
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            variant === 'solid' ? 'bg-current' : toneDot[tone],
            dot === 'pulse' && 'animate-pulse-dot text-current',
          )}
        />
      ) : null}
      {renderIcon(icon)}
      <span className="truncate">{children}</span>
    </span>
  );
}
