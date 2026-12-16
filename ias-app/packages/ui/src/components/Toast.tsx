import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { useExitFallback } from '../lib/useExitFallback';
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import { cn } from '../lib/cn';
import { useT } from '../providers/I18nProvider';

export type ToastTone = 'success' | 'error' | 'info' | 'warning';

export interface ToastOptions {
  title: ReactNode;
  description?: ReactNode;
  tone?: ToastTone;
  /** ms before auto-dismiss. 0 keeps it until dismissed. Default 5000 (errors 8000). */
  duration?: number;
  action?: { label: string; onClick: () => void };
  /** Reuse an id to replace an existing toast (e.g. "Saving…" → "Saved"). */
  id?: string;
}

interface ToastItem extends ToastOptions {
  id: string;
  tone: ToastTone;
}

export interface ToastApi {
  toast: (options: ToastOptions) => string;
  success: (title: ReactNode, description?: ReactNode) => string;
  error: (title: ReactNode, description?: ReactNode) => string;
  info: (title: ReactNode, description?: ReactNode) => string;
  warning: (title: ReactNode, description?: ReactNode) => string;
  dismiss: (id?: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

let counter = 0;

const toneStyles: Record<ToastTone, { icon: typeof Info; className: string }> = {
  success: { icon: CircleCheck, className: 'text-success' },
  error: { icon: CircleAlert, className: 'text-danger' },
  info: { icon: Info, className: 'text-primary' },
  warning: { icon: TriangleAlert, className: 'text-warning' },
};

export interface ToastProviderProps {
  children: ReactNode;
  /** Max toasts on screen. Default 4. */
  max?: number;
}

export function ToastProvider({ children, max = 4 }: ToastProviderProps) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id?: string) => {
    setItems((list) => (id ? list.filter((item) => item.id !== id) : []));
  }, []);

  const toast = useCallback(
    (options: ToastOptions) => {
      const id = options.id ?? `toast-${++counter}`;
      const item: ToastItem = { ...options, id, tone: options.tone ?? 'info' };
      setItems((list) => {
        const without = list.filter((t) => t.id !== id);
        return [...without, item].slice(-max);
      });
      return id;
    },
    [max],
  );

  const api = useMemo<ToastApi>(
    () => ({
      toast,
      dismiss,
      success: (title, description) => toast({ title, description, tone: 'success' }),
      error: (title, description) => toast({ title, description, tone: 'error' }),
      info: (title, description) => toast({ title, description, tone: 'info' }),
      warning: (title, description) => toast({ title, description, tone: 'warning' }),
    }),
    [toast, dismiss],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastViewport items={items} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

/** Show toasts: `const toast = useToast(); toast.success('Job scheduled')`. */
export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider> (or <UiProvider>).');
  return ctx;
}

function ToastViewport({
  items,
  onDismiss,
}: {
  items: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  const t = useT();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return createPortal(
    <section
      aria-label={t('ui.notifications')}
      data-ias-toast-region=""
      className="pointer-events-none fixed inset-x-0 z-[90] flex flex-col items-center gap-2 px-4 sm:items-end sm:px-6"
      style={{ bottom: 'calc(var(--ias-bottom-offset) + var(--ias-safe-bottom) + 16px)' }}
    >
      <AnimatePresence initial={false}>
        {items.map((item) => (
          <ToastCard key={item.id} item={item} onDismiss={onDismiss} />
        ))}
      </AnimatePresence>
    </section>,
    document.body,
  );
}

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: (id: string) => void }) {
  const t = useT();
  const { icon: Icon, className } = toneStyles[item.tone];
  const duration = item.duration ?? (item.tone === 'error' ? 8000 : 5000);
  const [paused, setPaused] = useState(false);
  // A dismissed toast never covers the page, even if its exit animation does not finish.
  const { exiting, gone } = useExitFallback();
  const remaining = useRef(duration);
  const startedAt = useRef(0);

  useEffect(() => {
    if (duration <= 0 || paused) return;
    startedAt.current = Date.now();
    const id = window.setTimeout(() => onDismiss(item.id), remaining.current);
    return () => {
      window.clearTimeout(id);
      remaining.current -= Date.now() - startedAt.current;
    };
  }, [duration, paused, item.id, onDismiss]);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 24, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12, scale: 0.96, transition: { duration: 0.18 } }}
      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
      role={item.tone === 'error' ? 'alert' : 'status'}
      aria-live={item.tone === 'error' ? 'assertive' : 'polite'}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={cn(
        'flex w-full max-w-[420px] items-start gap-3 rounded-lg border border-border bg-surface-2/95 p-3.5 pr-2 shadow-pop backdrop-blur-xl',
        exiting ? 'pointer-events-none' : 'pointer-events-auto',
        gone && 'hidden',
      )}
    >
      <Icon aria-hidden className={cn('mt-0.5 size-5 shrink-0', className)} strokeWidth={2.2} />
      <div className="min-w-0 flex-1 py-0.5">
        <div className="text-[0.9375rem] font-semibold leading-snug text-fg">{item.title}</div>
        {item.description ? (
          <div className="mt-0.5 text-sm leading-snug text-muted">{item.description}</div>
        ) : null}
        {item.action ? (
          <button
            type="button"
            onClick={() => {
              item.action?.onClick();
              onDismiss(item.id);
            }}
            className="mt-2 -ml-1 inline-flex min-h-9 items-center rounded-md px-1 text-sm font-semibold text-primary hover:underline"
          >
            {item.action.label}
          </button>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        aria-label={t('ui.dismiss')}
        // 44 px to tap (the app's touch rule), same footprint as before thanks to the negative margin.
        className="-m-1 grid size-11 shrink-0 place-items-center rounded-full text-subtle transition-colors hover:bg-fg/8 hover:text-fg"
      >
        <X aria-hidden className="size-4" />
      </button>
    </motion.div>
  );
}
