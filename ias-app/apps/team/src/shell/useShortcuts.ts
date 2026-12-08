import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { hasPermission } from '../auth/logic';
import { GO_TARGETS, INITIAL_STATE, isTypingTarget, nextShortcut, type ShortcutState } from './shortcuts';

export const CUSTOMER_SEARCH_ID = 'ias-customer-search';

/** Installs the office keyboard shortcuts (see shell/shortcuts.ts). */
export function useShortcuts({ enabled, onHelp }: { enabled: boolean; onHelp: () => void }): void {
  const navigate = useNavigate();
  const { who } = useAuth();
  const state = useRef<ShortcutState>(INITIAL_STATE);
  const help = useRef(onHelp);
  help.current = onHelp;

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTypingTarget(event.target)) return;
      // A dialog or sheet owns the keyboard while it is open.
      if (document.querySelector('[aria-modal="true"]')) return;
      const { state: next, action } = nextShortcut(state.current, event);
      state.current = next;
      if (!action) return;
      switch (action.type) {
        case 'search': {
          const input = document.getElementById(CUSTOMER_SEARCH_ID);
          if (!(input instanceof HTMLElement)) return;
          event.preventDefault();
          input.focus();
          if (input instanceof HTMLInputElement) input.select();
          return;
        }
        case 'new-job':
          if (!hasPermission(who, 'jobs.schedule')) return;
          event.preventDefault();
          navigate('/jobs/new');
          return;
        case 'help':
          event.preventDefault();
          help.current();
          return;
        case 'go': {
          const target = GO_TARGETS.find((g) => g.href === action.href);
          if (!target || !hasPermission(who, target.permission)) return;
          event.preventDefault();
          navigate(action.href);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, navigate, who]);
}
