import { motion } from 'motion/react';
import { cn } from '@ias/ui';
import { EASE_OUT, SPRING, useReduceMotion } from '../../lib/motion';

export interface DrawnCheckProps {
  /** Diameter in px. Default 96. */
  size?: number;
  /** Color classes for the ring and the mark (e.g. "text-success"). */
  className?: string;
  /** Seconds before the ring starts drawing. */
  delay?: number;
}

/**
 * A success mark that draws itself: the ring first, then the check, with a
 * soft pop of the whole badge. Decorative (the heading next to it says it).
 */
export function DrawnCheck({ size = 96, className, delay = 0 }: DrawnCheckProps) {
  const reduce = useReduceMotion();
  const draw = (start: number, duration: number) =>
    reduce
      ? { initial: { pathLength: 1, opacity: 1 }, animate: { pathLength: 1, opacity: 1 } }
      : {
          initial: { pathLength: 0, opacity: 0 },
          animate: { pathLength: 1, opacity: 1 },
          transition: { pathLength: { duration, ease: EASE_OUT, delay: delay + start }, opacity: { duration: 0.01, delay: delay + start } },
        };
  return (
    <motion.span
      aria-hidden
      initial={reduce ? false : { scale: 0.7, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ ...SPRING.stamp, delay }}
      className={cn('relative grid place-items-center rounded-full', className)}
      style={{ width: size, height: size }}
    >
      <span aria-hidden className="absolute inset-0 rounded-full bg-current opacity-[0.12]" />
      <span aria-hidden className="absolute -inset-4 rounded-full bg-current opacity-[0.12] blur-2xl" />
      <svg viewBox="0 0 64 64" fill="none" className="relative" style={{ width: size * 0.62, height: size * 0.62 }}>
        <motion.circle cx="32" cy="32" r="27" stroke="currentColor" strokeWidth="3" strokeLinecap="round" {...draw(0, 0.55)} />
        <motion.path
          d="M20.5 33.5 28.5 41.5 44 25"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
          {...draw(0.4, 0.4)}
        />
      </svg>
    </motion.span>
  );
}
