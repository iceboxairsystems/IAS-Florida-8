import { useEffect } from 'react';

/**
 * Bottom action bars on phones sit just above the app's tab bar. Toasts use
 * --ias-bottom-offset to stay above the tab bar; while one of these bars is
 * on screen the offset is raised so a toast never covers the next button.
 */
export const STICKY_BAR_CLASS =
  'sticky bottom-[calc(var(--ias-tabbar-h)+var(--ias-safe-bottom)+0.75rem)] z-20 lg:bottom-6';

const BAR_SPACE = 'calc(var(--ias-tabbar-h) + var(--ias-safe-bottom) + 5rem)';
let mounted = 0;

export function useStickyBarSpace(active = true): void {
  useEffect(() => {
    if (!active || typeof document === 'undefined') return;
    const root = document.documentElement;
    mounted += 1;
    root.style.setProperty('--ias-bottom-offset', BAR_SPACE);
    return () => {
      mounted -= 1;
      if (mounted === 0) root.style.removeProperty('--ias-bottom-offset');
    };
  }, [active]);
}
