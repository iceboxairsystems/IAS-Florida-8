import { AnimatePresence, motion } from 'motion/react';
import { LoaderCircle, Smartphone } from 'lucide-react';
import { cn, useFormatters } from '@ias/ui';
import type { DraftState } from '../drafts';
import { useFieldT } from '../i18n';

/** "Saved on this phone · 2:14 PM": the draft is safe on the device even before the server has it. */
export function DraftStatus({ draft, className }: { draft: Pick<DraftState<unknown>, 'saving' | 'savedAt'>; className?: string }) {
  const t = useFieldT();
  const f = useFormatters();
  const text = draft.saving ? t('field.draft.saving') : draft.savedAt ? t('field.draft.savedAt', { time: f.time(draft.savedAt) }) : null;
  return (
    <AnimatePresence initial={false}>
      {text ? (
        <motion.span
          key={draft.saving ? 'saving' : 'saved'}
          role="status"
          title={t('field.draft.savedHint')}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className={cn(
            'inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-pill border px-2.5 text-caption font-medium',
            draft.saving ? 'border-border bg-surface-2 text-muted' : 'border-success/30 bg-success/10 text-success',
            className,
          )}
        >
          {draft.saving ? (
            <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin" />
          ) : (
            <Smartphone aria-hidden className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{text}</span>
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}
