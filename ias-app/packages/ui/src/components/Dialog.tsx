import { useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { useExitFallback } from '../lib/useExitFallback';
import { X } from 'lucide-react';
import { cn } from '../lib/cn';
import { useModalBehavior } from '../lib/modal';
import { useT } from '../providers/I18nProvider';
import { Button } from './Button';
import { Portal } from './primitives';

export type DialogSize = 'sm' | 'md' | 'lg' | 'xl';

const sizeClass: Record<DialogSize, string> = {
  sm: 'sm:max-w-md',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
  xl: 'sm:max-w-4xl',
};

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Action buttons, right-aligned (stacked full-width on phones). */
  footer?: ReactNode;
  size?: DialogSize;
  /** Icon tile above the title (confirmations). */
  icon?: ReactNode;
  closeOnOverlayClick?: boolean;
  closeOnEsc?: boolean;
  hideCloseButton?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Use "alertdialog" for destructive confirmations. */
  role?: 'dialog' | 'alertdialog';
  className?: string;
}

/**
 * Modal dialog: focus trap, Esc to close, scroll lock, focus restore.
 * Centered on desktop, anchored to the bottom on phones (easy thumb reach).
 */
export function Dialog(props: DialogProps) {
  return (
    <Portal>
      <AnimatePresence>
        {props.open ? <DialogLayer key="dialog" {...props} /> : null}
      </AnimatePresence>
    </Portal>
  );
}

function DialogLayer({
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  icon,
  closeOnOverlayClick = true,
  closeOnEsc = true,
  hideCloseButton,
  initialFocusRef,
  role = 'dialog',
  className,
}: DialogProps) {
  const t = useT();
  const present = useIsPresent();
  // Leaving: never blocks the page, and hides itself if the exit animation does not finish.
  const { exiting, gone } = useExitFallback();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  useModalBehavior(panelRef, { open: present, onClose, initialFocusRef, closeOnEsc });

  return (
    <div
      aria-hidden={exiting || undefined}
      className={cn(
        'fixed inset-0 z-[80] flex items-end justify-center sm:items-center sm:p-6',
        exiting && 'pointer-events-none',
        gone && 'hidden',
      )}
    >
      <motion.div
        aria-hidden
        className="absolute inset-0 bg-overlay backdrop-blur-[6px]"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        onClick={closeOnOverlayClick ? onClose : undefined}
      />
      <motion.div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        initial={{ opacity: 0, y: 32, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 24, scale: 0.98, transition: { duration: 0.16 } }}
        transition={{ type: 'spring', stiffness: 380, damping: 34 }}
        className={cn(
          'relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-border bg-surface-1 shadow-pop outline-none sm:rounded-2xl',
          sizeClass[size],
          className,
        )}
      >
        <div className="flex items-start gap-3 px-5 pt-5 pb-3 sm:px-6 sm:pt-6">
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            {icon}
            <div className="flex flex-col gap-1">
              <h2
                id={titleId}
                className="font-display text-[1.5rem] leading-tight font-normal text-fg"
              >
                {title}
              </h2>
              {description ? (
                <p id={descId} className="text-sm leading-relaxed text-muted">
                  {description}
                </p>
              ) : null}
            </div>
          </div>
          {!hideCloseButton ? (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('ui.close')}
              data-modal-close=""
              className="-mt-1 -mr-2 grid size-11 shrink-0 place-items-center rounded-full text-subtle transition-colors hover:bg-fg/8 hover:text-fg"
            >
              <X aria-hidden className="size-5" />
            </button>
          ) : null}
        </div>
        {children ? (
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 sm:px-6">{children}</div>
        ) : null}
        {footer ? (
          <div className="flex flex-col-reverse gap-2.5 border-t border-border bg-surface-1 px-5 pt-4 pb-[max(1rem,var(--ias-safe-bottom))] sm:flex-row sm:justify-end sm:px-6 sm:pb-5 [&>*]:w-full sm:[&>*]:w-auto">
            {footer}
          </div>
        ) : null}
      </motion.div>
    </div>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button for destructive actions. */
  danger?: boolean;
  icon?: ReactNode;
}

/**
 * Yes/no confirmation. Shows a spinner while an async onConfirm runs and closes itself once it
 * resolves; a rejected onConfirm leaves the dialog open so the caller can show the error.
 */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
  cancelLabel,
  danger,
  icon,
}: ConfirmDialogProps) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      onClose={busy ? () => {} : onClose}
      title={title}
      description={description}
      size="sm"
      icon={icon}
      role={danger ? 'alertdialog' : 'dialog'}
      initialFocusRef={danger ? cancelRef : undefined}
      footer={
        <>
          <Button ref={cancelRef} variant="ghost" onClick={onClose} disabled={busy}>
            {cancelLabel ?? t('ui.cancel')}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
              } catch {
                // The caller has shown the error (toast / inline); the dialog stays open for another try.
                setBusy(false);
                return;
              }
              setBusy(false);
              onClose();
            }}
          >
            {confirmLabel ?? t('ui.confirm')}
          </Button>
        </>
      }
    />
  );
}
