import { useEffect, useId, type RefObject } from 'react';
import { useEvent } from './hooks';

const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'audio[controls]',
  'video[controls]',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function getFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.hasAttribute('inert') && el.getAttribute('aria-hidden') !== 'true' && !el.closest('[inert]'),
  );
}

/* Stack of open modal layers: only the top one traps focus and reacts to Esc. */
const stack: string[] = [];
let lockCount = 0;
let savedOverflow = '';
let savedPaddingRight = '';

function lockScroll() {
  if (typeof document === 'undefined') return;
  if (lockCount === 0) {
    const body = document.body;
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    savedOverflow = body.style.overflow;
    savedPaddingRight = body.style.paddingRight;
    body.style.overflow = 'hidden';
    if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`;
  }
  lockCount += 1;
}

function unlockScroll() {
  if (typeof document === 'undefined') return;
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount === 0) {
    document.body.style.overflow = savedOverflow;
    document.body.style.paddingRight = savedPaddingRight;
  }
}

export interface ModalBehaviorOptions {
  open: boolean;
  onClose: () => void;
  /** Element to focus first; defaults to `[data-autofocus]`, then the first focusable (skipping `[data-modal-close]`), then the panel. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  closeOnEsc?: boolean;
}

/**
 * Focus trap + Esc to close + body scroll lock + focus restore, for Dialog and Sheet.
 * Nested layers are supported: only the top-most one handles keys.
 */
export function useModalBehavior(panelRef: RefObject<HTMLElement | null>, options: ModalBehaviorOptions): void {
  const { open, initialFocusRef, closeOnEsc = true } = options;
  const id = useId();
  const onClose = useEvent(options.onClose);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    stack.push(id);
    lockScroll();

    const panel = panelRef.current;
    if (panel) {
      const focusable = getFocusable(panel);
      const target =
        initialFocusRef?.current ??
        panel.querySelector<HTMLElement>('[data-autofocus]') ??
        focusable.find((el) => !el.hasAttribute('data-modal-close')) ??
        focusable[0] ??
        panel;
      target.focus({ preventScroll: true });
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (stack[stack.length - 1] !== id) return;
      const root = panelRef.current;
      if (!root) return;
      if (event.key === 'Escape' && closeOnEsc) {
        event.stopPropagation();
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = getFocusable(root);
      if (focusable.length === 0) {
        event.preventDefault();
        root.focus();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !root.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !root.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    /* Pull focus back if something outside the top layer receives it. */
    const onFocusIn = (event: FocusEvent) => {
      if (stack[stack.length - 1] !== id) return;
      const root = panelRef.current;
      const target = event.target as Node | null;
      if (root && target && !root.contains(target) && !(target as HTMLElement).closest?.('[data-ias-toast-region]')) {
        (getFocusable(root)[0] ?? root).focus({ preventScroll: true });
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocusIn);
      const index = stack.lastIndexOf(id);
      if (index >= 0) stack.splice(index, 1);
      unlockScroll();
      if (previouslyFocused && typeof previouslyFocused.focus === 'function' && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [open, id, panelRef, initialFocusRef, closeOnEsc, onClose]);
}
