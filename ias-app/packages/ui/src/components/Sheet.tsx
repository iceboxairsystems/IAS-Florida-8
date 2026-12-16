import { useId, useRef, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, motion, useDragControls, useIsPresent, type PanInfo } from 'motion/react';
import { useExitFallback } from '../lib/useExitFallback';
import { X } from 'lucide-react';
import { cn } from '../lib/cn';
import { useIsDesktop } from '../lib/hooks';
import { useModalBehavior } from '../lib/modal';
import { useT } from '../providers/I18nProvider';
import { Portal } from './primitives';

export type SheetSide = 'auto' | 'bottom' | 'right' | 'left';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** auto = bottom sheet on phones, right drawer on desktop (≥ 1024px). */
  side?: SheetSide;
  /** Drawer width on desktop. */
  width?: 'sm' | 'md' | 'lg';
  initialFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
}

const widthClass = { sm: 'w-[380px]', md: 'w-[460px]', lg: 'w-[620px]' };

/** Bottom sheet (drag down to dismiss) on phones; side drawer on desktop. */
export function Sheet(props: SheetProps) {
  return (
    <Portal>
      <AnimatePresence>{props.open ? <SheetLayer key="sheet" {...props} /> : null}</AnimatePresence>
    </Portal>
  );
}

function SheetLayer({
  onClose,
  title,
  description,
  children,
  footer,
  side = 'auto',
  width = 'md',
  initialFocusRef,
  className,
}: SheetProps) {
  const t = useT();
  const present = useIsPresent();
  // Leaving: never blocks the page, and hides itself if the exit animation does not finish.
  const { exiting, gone } = useExitFallback();
  const isDesktop = useIsDesktop();
  const panelRef = useRef<HTMLDivElement>(null);
  const dragControls = useDragControls();
  const titleId = useId();
  const descId = useId();
  useModalBehavior(panelRef, { open: present, onClose, initialFocusRef });

  const resolved = side === 'auto' ? (isDesktop ? 'right' : 'bottom') : side;
  const bottom = resolved === 'bottom';
  const hidden = bottom ? { y: '100%' } : resolved === 'right' ? { x: '100%' } : { x: '-100%' };

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 120 || info.velocity.y > 600) onClose();
  };

  return (
    <div
      aria-hidden={exiting || undefined}
      className={cn('fixed inset-0 z-[80]', exiting && 'pointer-events-none', gone && 'hidden')}
    >
      <motion.div
        aria-hidden
        className="absolute inset-0 bg-overlay backdrop-blur-[4px]"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.22 }}
        onClick={onClose}
      />
      <motion.div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        initial={hidden}
        animate={{ x: 0, y: 0 }}
        exit={hidden}
        transition={{ type: 'spring', stiffness: 360, damping: 38 }}
        drag={bottom ? 'y' : false}
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.6 }}
        dragSnapToOrigin
        onDragEnd={bottom ? onDragEnd : undefined}
        className={cn(
          'absolute flex flex-col border-border bg-surface-1 shadow-pop outline-none',
          bottom
            ? 'inset-x-0 bottom-0 max-h-[92dvh] rounded-t-2xl border-t'
            : cn(
                'inset-y-0 max-w-full',
                widthClass[width],
                resolved === 'right' ? 'right-0 border-l' : 'left-0 border-r',
              ),
          className,
        )}
      >
        <div
          onPointerDown={bottom ? (e) => dragControls.start(e) : undefined}
          className={cn(bottom && 'cursor-grab touch-none active:cursor-grabbing')}
        >
          {bottom ? (
            <div className="flex justify-center pt-2.5 pb-1" aria-hidden>
              <span className="h-1.5 w-11 rounded-full bg-fg/20" />
            </div>
          ) : null}
          <div
            className={cn(
              'flex items-start gap-3 px-5',
              bottom ? 'pt-2 pb-3' : 'pt-[max(1.25rem,var(--ias-safe-top))] pb-4 sm:px-6',
            )}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h2
                id={titleId}
                className="font-display text-[1.375rem] leading-tight font-normal text-fg"
              >
                {title}
              </h2>
              {description ? (
                <p id={descId} className="text-sm text-muted">
                  {description}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('ui.close')}
              data-modal-close=""
              className="-mr-2 grid size-11 shrink-0 place-items-center rounded-full text-subtle transition-colors hover:bg-fg/8 hover:text-fg"
            >
              <X aria-hidden className="size-5" />
            </button>
          </div>
        </div>
        <div
          className={cn(
            'min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 sm:px-6',
            !footer && 'pb-[max(1.25rem,var(--ias-safe-bottom))]',
          )}
        >
          {children}
        </div>
        {footer ? (
          <div className="flex flex-col-reverse gap-2.5 border-t border-border px-5 pt-4 pb-[max(1rem,var(--ias-safe-bottom))] sm:flex-row sm:justify-end sm:px-6 [&>*]:w-full sm:[&>*]:w-auto">
            {footer}
          </div>
        ) : null}
      </motion.div>
    </div>
  );
}
