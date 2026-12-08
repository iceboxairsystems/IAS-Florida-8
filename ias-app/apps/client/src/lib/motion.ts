/**
 * The app's motion vocabulary, in one place so every screen moves the same way.
 * Durations stay ≤ 360 ms (docs/DESIGN.md §1.7); `MotionConfig reducedMotion="user"`
 * in UiProvider turns transform animations off when the phone asks for less motion.
 */
import { useReducedMotionConfig, type Transition, type Variants } from 'motion/react';

/** The website's ease-out (cubic-bezier(.22,1,.36,1)). */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

export const SPRING = {
  /** Selection, toggles: quick with a hint of overshoot. */
  snappy: { type: 'spring', stiffness: 420, damping: 30 } satisfies Transition,
  /** A card lifting when chosen. */
  lift: { type: 'spring', stiffness: 320, damping: 24 } satisfies Transition,
  /** Big confirmation marks (seal, check). */
  stamp: { type: 'spring', stiffness: 260, damping: 18 } satisfies Transition,
} as const;

/** Page change: fade + 12 px slide in (200 ms), short fade out (120 ms). */
export const pageVariants: Variants = {
  initial: { opacity: 0, y: 12 },
  enter: { opacity: 1, y: 0, transition: { duration: 0.2, ease: EASE_OUT } },
  exit: { opacity: 0, y: -6, transition: { duration: 0.12, ease: 'easeIn' } },
};

/** Parent of a staggered list: children animate `riseItem` one after another. */
export function staggerParent(stagger = 0.06, delay = 0): Variants {
  return {
    hidden: {},
    show: { transition: { staggerChildren: stagger, delayChildren: delay } },
  };
}

/** A card or row rising into place. */
export const riseItem: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.36, ease: EASE_OUT } },
};

/** A small mark popping in (badges, check marks). */
export const popItem: Variants = {
  hidden: { opacity: 0, scale: 0.8 },
  show: { opacity: 1, scale: 1, transition: SPRING.snappy },
};

/**
 * What identifies "a page" for the transition: the path only, so changing a
 * tab through the query string (?tab=past) doesn't re-animate the screen.
 */
export function pageKey(location: { pathname: string }): string {
  return location.pathname.replace(/\/+$/, '') || '/';
}

/**
 * Whether animations should be skipped right now: the device's reduce-motion
 * setting as MotionConfig sees it (UiProvider passes reducedMotion="user").
 * Unlike motion's useReducedMotion, this also honors a MotionConfig override.
 */
export function useReduceMotion(): boolean {
  return Boolean(useReducedMotionConfig());
}

/** True when the device asks for less motion (safe without a window, e.g. tests). */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}
