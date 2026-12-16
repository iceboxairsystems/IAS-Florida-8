import { useEffect, useState } from 'react';
import { useIsPresent } from 'motion/react';

/**
 * Safety net for layers that animate out inside AnimatePresence (dialogs, sheets, toasts).
 *
 * While a layer is leaving it must never block the screen, and when its exit animation does
 * not finish it must not stay on top. That happened in production builds when the close came
 * together with a data refresh (the technician's "Complete the job"): the dark backdrop stayed
 * over the page. So: `exiting` makes the layer non-interactive at once, and `gone` hides it
 * (display: none) `ms` after the exit started if it is still there. When the animation ends on
 * time, AnimatePresence removes the layer before the timer fires.
 */
export function useExitFallback(ms = 450): { exiting: boolean; gone: boolean } {
  const present = useIsPresent();
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    if (present) {
      setTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => setTimedOut(true), ms);
    return () => window.clearTimeout(timer);
  }, [present, ms]);
  return { exiting: !present, gone: !present && timedOut };
}
