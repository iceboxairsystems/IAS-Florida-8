import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowDown } from 'lucide-react';
import { Spinner, cn, useMediaQuery } from '@ias/ui';
import { useReduceMotion } from '../lib/motion';
import { PULL_THRESHOLD, canStartPull, pullDistance, pullProgress } from '../lib/pull';
import { useAppT } from '../i18n';

export interface PullToRefreshProps {
  /** Resolves when fresh data is in. */
  onRefresh: () => Promise<unknown>;
}

/**
 * Drag down from the top of a screen to refresh it (touch screens only).
 * An indicator follows the finger under the top bar; past the threshold it
 * spins while the data reloads. Mouse users have the normal reload.
 */
export function PullToRefresh({ onRefresh }: PullToRefreshProps) {
  const t = useAppT();
  const coarse = useMediaQuery('(pointer: coarse)');
  const reduce = useReduceMotion();
  const [distance, setDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const startY = useRef<number | null>(null);
  const armed = useRef(false);
  const busy = useRef(false);
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;

  useEffect(() => {
    if (!coarse) return;
    const onStart = (event: TouchEvent) => {
      if (busy.current || event.touches.length !== 1) return;
      if (!canStartPull(window.scrollY, true)) return;
      // Pulling inside a horizontally scrolling list or the 3D canvas should not refresh.
      const target = event.target as HTMLElement | null;
      if (target?.closest('canvas, [data-no-pull]')) return;
      startY.current = event.touches[0]!.clientY;
      armed.current = false;
    };
    const onMove = (event: TouchEvent) => {
      if (startY.current === null || busy.current) return;
      const dy = event.touches[0]!.clientY - startY.current;
      if (dy <= 0 || window.scrollY > 0) {
        if (armed.current) setDistance(0);
        armed.current = false;
        return;
      }
      armed.current = true;
      setDistance(pullDistance(dy));
    };
    const onEnd = () => {
      if (startY.current === null) return;
      startY.current = null;
      if (!armed.current) return;
      armed.current = false;
      setDistance((current) => {
        if (current >= PULL_THRESHOLD && !busy.current) {
          busy.current = true;
          setRefreshing(true);
          const started = Date.now();
          Promise.resolve(refresh.current())
            .catch(() => undefined)
            .finally(() => {
              // Keep the spinner on screen long enough to be seen.
              window.setTimeout(
                () => {
                  setRefreshing(false);
                  setDistance(0);
                  busy.current = false;
                },
                Math.max(0, 600 - (Date.now() - started)),
              );
            });
          return PULL_THRESHOLD;
        }
        return 0;
      });
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd, { passive: true });
    window.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
    };
  }, [coarse]);

  if (!coarse) return null;
  const progress = pullProgress(distance);
  const visible = distance > 0 || refreshing;
  const ready = progress >= 1;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 z-20 flex justify-center lg:hidden"
      style={{ top: 'calc(var(--ias-safe-top) + var(--ias-topbar-h) + 6px)' }}
    >
      <motion.div
        animate={{ y: visible ? Math.min(distance, PULL_THRESHOLD) * 0.55 : -24, opacity: visible ? 1 : 0, scale: visible ? 0.75 + progress * 0.25 : 0.75 }}
        transition={refreshing || distance === 0 ? { type: 'spring', stiffness: 380, damping: 32 } : { duration: 0 }}
        className={cn(
          'glass-strong grid size-11 place-items-center rounded-full border border-border shadow-pop',
          ready || refreshing ? 'text-primary' : 'text-subtle',
        )}
      >
        {refreshing ? (
          <Spinner label={t('common.refreshing')} className="text-primary" />
        ) : (
          <motion.span
            animate={{ rotate: ready ? 180 : 0 }}
            transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 400, damping: 28 }}
            className="grid place-items-center"
          >
            <ArrowDown aria-hidden className="size-5" strokeWidth={2.2} />
          </motion.span>
        )}
      </motion.div>
    </div>
  );
}
