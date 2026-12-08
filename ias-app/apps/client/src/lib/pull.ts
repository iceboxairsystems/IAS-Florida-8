/**
 * Pull-to-refresh arithmetic (kept apart from the component so it can be tested).
 * The finger's distance is damped so the indicator never runs away from it.
 */

/** Distance (px) at which releasing refreshes. */
export const PULL_THRESHOLD = 72;
/** The furthest the indicator travels. */
export const PULL_MAX = 110;

/** Damped travel of the indicator for a raw downward drag of `dy` px. */
export function pullDistance(dy: number): number {
  if (dy <= 0) return 0;
  // Rubber band: full response for the first third, then diminishing returns.
  const eased = dy <= 36 ? dy : 36 + (dy - 36) * 0.5;
  return Math.min(PULL_MAX, Math.round(eased));
}

/** 0 → 1 as the pull approaches the threshold (clamped). */
export function pullProgress(distance: number): number {
  return Math.max(0, Math.min(1, distance / PULL_THRESHOLD));
}

/** Only a pull that starts at the very top of the page counts. */
export function canStartPull(scrollY: number, coarsePointer: boolean): boolean {
  return coarsePointer && scrollY <= 0;
}
