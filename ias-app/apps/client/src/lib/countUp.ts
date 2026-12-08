/**
 * Numbers that count up to their value (bills, membership price) instead of
 * appearing at once. With "reduce motion" the value is shown immediately.
 */
import { useEffect, useRef, useState } from 'react';
import { animate } from 'motion/react';
import { EASE_OUT, useReduceMotion } from './motion';

export interface CountUpOptions {
  /** Seconds. Default 0.9. */
  duration?: number;
  /** Where the first count starts. Default 0. */
  from?: number;
  /** Turns the animation off (e.g. while data is still loading). */
  enabled?: boolean;
}

/** Duration that feels right for the size of the change (short for small changes). */
export function countUpDuration(from: number, to: number, max = 0.9): number {
  const delta = Math.abs(to - from);
  if (delta === 0) return 0;
  if (delta < 100) return Math.min(max, 0.3);
  if (delta < 10_000) return Math.min(max, 0.6);
  return max;
}

/** The value to show right now while counting from `current` toward `target`. */
export function useCountUp(target: number, { duration = 0.9, from = 0, enabled = true }: CountUpOptions = {}): number {
  const reduce = useReduceMotion();
  const skip = reduce || !enabled;
  const [value, setValue] = useState(() => (skip ? target : from));
  const shown = useRef(value);

  useEffect(() => {
    if (skip) {
      shown.current = target;
      setValue(target);
      return;
    }
    const start = shown.current;
    if (start === target) return;
    const controls = animate(start, target, {
      duration: countUpDuration(start, target, duration),
      ease: EASE_OUT,
      onUpdate: (v) => {
        shown.current = Math.round(v);
        setValue(shown.current);
      },
      onComplete: () => {
        shown.current = target;
        setValue(target);
      },
    });
    return () => controls.stop();
  }, [target, duration, skip]);

  return skip ? target : value;
}
