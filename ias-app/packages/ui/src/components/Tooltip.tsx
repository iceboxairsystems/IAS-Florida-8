import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from '../lib/cn';
import { Portal } from './primitives';

export type TooltipSide = 'top' | 'bottom' | 'left' | 'right';

export interface TooltipProps {
  content: ReactNode;
  /** One focusable element (button, link…). It receives aria-describedby. */
  children: ReactElement;
  side?: TooltipSide;
  /** ms before showing on hover. Default 350. Focus shows immediately. */
  delay?: number;
  disabled?: boolean;
  className?: string;
}

interface Position {
  top: number;
  left: number;
  side: TooltipSide;
}

const GAP = 8;

function computePosition(trigger: DOMRect, tip: DOMRect, preferred: TooltipSide): Position {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let side = preferred;
  if (side === 'top' && trigger.top - tip.height - GAP < 4) side = 'bottom';
  else if (side === 'bottom' && trigger.bottom + tip.height + GAP > vh - 4) side = 'top';
  else if (side === 'right' && trigger.right + tip.width + GAP > vw - 4) side = 'left';
  else if (side === 'left' && trigger.left - tip.width - GAP < 4) side = 'right';

  let top = 0;
  let left = 0;
  if (side === 'top' || side === 'bottom') {
    top = side === 'top' ? trigger.top - tip.height - GAP : trigger.bottom + GAP;
    left = trigger.left + trigger.width / 2 - tip.width / 2;
  } else {
    top = trigger.top + trigger.height / 2 - tip.height / 2;
    left = side === 'left' ? trigger.left - tip.width - GAP : trigger.right + GAP;
  }
  left = Math.min(Math.max(4, left), vw - tip.width - 4);
  top = Math.min(Math.max(4, top), vh - tip.height - 4);
  return { top, left, side };
}

/**
 * Short hint on hover and keyboard focus. Non-essential info only: touch users
 * never see it, so the trigger must make sense without it (aria-label etc.).
 */
export function Tooltip({ content, children, side = 'top', delay = 350, disabled, className }: TooltipProps) {
  const id = useId();
  const triggerRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<Position | null>(null);

  const show = useCallback(
    (immediate: boolean) => {
      if (disabled) return;
      window.clearTimeout(timer.current);
      if (immediate) setOpen(true);
      else timer.current = window.setTimeout(() => setOpen(true), delay);
    },
    [delay, disabled],
  );
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setOpen(false);
    setPos(null);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const update = useCallback(() => {
    const trigger = triggerRef.current?.firstElementChild ?? triggerRef.current;
    const tip = tipRef.current;
    if (!trigger || !tip) return;
    setPos(computePosition(trigger.getBoundingClientRect(), tip.getBoundingClientRect(), side));
  }, [side]);

  useLayoutEffect(() => {
    if (!open) return;
    update();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && hide();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, update, hide]);

  const child = isValidElement<{ 'aria-describedby'?: string }>(children)
    ? cloneElement(children, {
        'aria-describedby': cn(children.props['aria-describedby'], open && id) || undefined,
      })
    : children;

  const offset = pos?.side === 'top' ? 4 : pos?.side === 'bottom' ? -4 : 0;

  return (
    <>
      <span
        ref={triggerRef}
        className="inline-flex"
        onPointerEnter={(e) => e.pointerType === 'mouse' && show(false)}
        onPointerLeave={hide}
        onFocus={(e) => (e.target as HTMLElement).matches?.(':focus-visible') && show(true)}
        onBlur={hide}
        onPointerDown={hide}
      >
        {child}
      </span>
      <Portal>
        <AnimatePresence>
          {open ? (
            <motion.div
              ref={tipRef}
              id={id}
              role="tooltip"
              initial={{ opacity: 0, y: offset, scale: 0.97 }}
              animate={{ opacity: pos ? 1 : 0, y: 0, scale: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
              className={cn(
                'pointer-events-none fixed z-[100] max-w-64 rounded-sm border border-border bg-surface-3 px-2.5 py-1.5 text-caption font-medium text-fg shadow-pop',
                className,
              )}
            >
              {content}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </Portal>
    </>
  );
}
