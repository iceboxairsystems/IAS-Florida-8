/**
 * Office keyboard shortcuts, as a pure state machine so it is unit-tested:
 *   /        focus the customer search
 *   n        new job
 *   ?        show the shortcut list
 *   g then … go to a screen (t today, s schedule, j jobs, c customers, i invoices, e estimates, r requests)
 */
import type { Permission } from '@ias/shared';

export interface GoTarget {
  key: string;
  href: string;
  permission: Permission;
  labelKey: `nav.${'today' | 'schedule' | 'jobs' | 'customers' | 'invoices' | 'requests'}` | 'estimates.nav';
}

export const GO_TARGETS: readonly GoTarget[] = [
  { key: 't', href: '/today', permission: 'dashboard.office', labelKey: 'nav.today' },
  { key: 's', href: '/schedule', permission: 'jobs.schedule', labelKey: 'nav.schedule' },
  { key: 'j', href: '/jobs', permission: 'jobs.read_all', labelKey: 'nav.jobs' },
  { key: 'c', href: '/customers', permission: 'customers.read', labelKey: 'nav.customers' },
  { key: 'i', href: '/invoices', permission: 'invoices.write', labelKey: 'nav.invoices' },
  { key: 'e', href: '/estimates', permission: 'estimates.write', labelKey: 'estimates.nav' },
  { key: 'r', href: '/requests', permission: 'requests.manage', labelKey: 'nav.requests' },
];

/** How long the "g" prefix waits for its second key. */
export const SEQUENCE_TIMEOUT_MS = 1500;

export type ShortcutAction = { type: 'search' } | { type: 'new-job' } | { type: 'help' } | { type: 'go'; href: string };

export interface ShortcutState {
  /** A pending prefix key ("g") and when it was pressed. */
  pending: { key: 'g'; at: number } | null;
}

export const INITIAL_STATE: ShortcutState = { pending: null };

export interface KeyLike {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
}

/** True when the key press belongs to a text field or a modified combination (never hijacked). */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if ((target as HTMLElement).isContentEditable) return true;
  return Boolean(target.closest('[contenteditable=""], [contenteditable="true"]'));
}

/** Next state and the action to run (if any) for a key press. */
export function nextShortcut(state: ShortcutState, event: KeyLike, now = Date.now()): { state: ShortcutState; action: ShortcutAction | null } {
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return { state: INITIAL_STATE, action: null };
  const key = event.key;
  if (state.pending && now - state.pending.at <= SEQUENCE_TIMEOUT_MS) {
    const target = GO_TARGETS.find((g) => g.key === key.toLowerCase());
    return { state: INITIAL_STATE, action: target ? { type: 'go', href: target.href } : null };
  }
  switch (key) {
    case 'g':
      return { state: { pending: { key: 'g', at: now } }, action: null };
    case '/':
      return { state: INITIAL_STATE, action: { type: 'search' } };
    case 'n':
      return { state: INITIAL_STATE, action: { type: 'new-job' } };
    case '?':
      return { state: INITIAL_STATE, action: { type: 'help' } };
    default:
      return { state: INITIAL_STATE, action: null };
  }
}
