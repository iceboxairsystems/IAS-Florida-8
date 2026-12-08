/**
 * Shared motion vocabulary for the team app. Everything here respects
 * "reduce motion": UiProvider wraps the app in <MotionConfig reducedMotion="user">,
 * so transforms are skipped for those users, and AnimatedNumber jumps straight
 * to the final value.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { animate, motion, useReducedMotion, type Variants } from 'motion/react';
import { cn } from '@ias/ui';

/** The website's ease-out-expo. */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;
export const SPRING_SNAPPY = { type: 'spring', stiffness: 520, damping: 40 } as const;
export const SPRING_SOFT = { type: 'spring', stiffness: 320, damping: 26 } as const;

export const staggerContainer: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.05, delayChildren: 0.03 } },
};

export const staggerItem: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.32, ease: EASE_OUT } },
};

/** Fade + slide in for a screen (≈200 ms). No exit animation: the next screen takes over at once. */
export function PageTransition({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: EASE_OUT }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

type StaggerTag = 'div' | 'ul' | 'ol' | 'li' | 'section' | 'article' | 'aside';
const tags = {
  div: motion.div,
  ul: motion.ul,
  ol: motion.ol,
  li: motion.li,
  section: motion.section,
  article: motion.article,
  aside: motion.aside,
};

export interface StaggerProps {
  children: ReactNode;
  as?: StaggerTag;
  className?: string;
  /** Delay before the first child, seconds. */
  delay?: number;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  role?: string;
}

/** Container whose <StaggerItem> children appear one after the other. */
export function Stagger({ children, as = 'div', className, delay = 0.03, ...rest }: StaggerProps) {
  const Tag = tags[as];
  return (
    <Tag
      variants={{ hidden: {}, show: { transition: { staggerChildren: 0.05, delayChildren: delay } } }}
      initial="hidden"
      animate="show"
      className={className}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export function StaggerItem({ children, as = 'div', className }: { children: ReactNode; as?: StaggerTag; className?: string }) {
  const Tag = tags[as];
  return (
    <Tag variants={staggerItem} className={className}>
      {children}
    </Tag>
  );
}

export interface AnimatedNumberProps {
  value: number;
  /** Formats the (interpolated) value. Default: rounded integer. */
  format?: (value: number) => string;
  /** Seconds. Default 0.9. */
  duration?: number;
  /** Count up from zero on first render (default) or start at the value. */
  fromZero?: boolean;
  className?: string;
}

/**
 * Counts from the previous value to the new one (KPI tiles, totals). Reduced
 * motion, or a format that can't interpolate (first paint), shows the value at once.
 */
export function AnimatedNumber({ value, format, duration = 0.9, fromZero = true, className }: AnimatedNumberProps) {
  const reduce = useReducedMotion();
  const previous = useRef(fromZero ? 0 : value);
  // The interpolated number is state; formatting happens at render time, so a
  // language switch re-formats at once without restarting the animation.
  const [current, setCurrent] = useState(() => (fromZero && !reduce ? 0 : value));

  useEffect(() => {
    const from = previous.current;
    previous.current = value;
    if (reduce || from === value || !Number.isFinite(from) || !Number.isFinite(value)) {
      setCurrent(value);
      return;
    }
    const controls = animate(from, value, {
      duration,
      ease: EASE_OUT,
      onUpdate: (v) => setCurrent(v),
      onComplete: () => setCurrent(value),
    });
    return () => controls.stop();
  }, [value, duration, reduce]);

  const text = format ? format(current) : String(Math.round(current));
  return <span className={cn('tabular-nums', className)}>{text}</span>;
}
