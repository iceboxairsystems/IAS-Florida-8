/**
 * Pull-to-refresh for the technician's day: drag the page down from the top, let go past the
 * threshold, and the list reloads. Touch only (a mouse has the refresh button).
 */
import { useEffect, useRef, useState } from 'react';

/** Pull needed (in px of indicator travel) before letting go refreshes. */
export const PULL_THRESHOLD = 64;
const MAX_PULL = 110;

/**
 * How far the indicator opens for a finger that moved from `startY` to `currentY`: nothing unless
 * the page is scrolled to the top, half the finger's travel (resistance), capped.
 */
export function pullDistance(startY: number, currentY: number, scrollTop: number): number {
  if (scrollTop > 0) return 0;
  const travel = currentY - startY;
  return travel > 0 ? Math.min(Math.round(travel * 0.5), MAX_PULL) : 0;
}

export function usePullToRefresh(onRefresh: () => Promise<unknown> | unknown, enabled = true) {
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const pullRef = useRef(0);
  const startY = useRef<number | null>(null);
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const scroller = document.scrollingElement ?? document.documentElement;
    const update = (value: number) => {
      pullRef.current = value;
      setPull(value);
    };
    const onStart = (event: TouchEvent) => {
      startY.current = scroller.scrollTop <= 0 ? (event.touches[0]?.clientY ?? null) : null;
    };
    const onMove = (event: TouchEvent) => {
      if (startY.current === null) return;
      update(pullDistance(startY.current, event.touches[0]?.clientY ?? startY.current, scroller.scrollTop));
    };
    const onEnd = () => {
      if (startY.current === null) return;
      startY.current = null;
      const release = pullRef.current;
      update(0);
      if (release >= PULL_THRESHOLD) {
        setRefreshing(true);
        Promise.resolve()
          .then(() => refresh.current())
          .finally(() => setRefreshing(false));
      }
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
    };
  }, [enabled]);

  return { pull, refreshing, ready: pull >= PULL_THRESHOLD };
}
