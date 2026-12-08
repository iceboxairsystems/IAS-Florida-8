import { AnimatePresence, motion } from 'motion/react';
import { StatusPill, type StatusPillProps } from '@ias/ui';
import { EASE_OUT } from '../lib/motion';

/** A StatusPill that morphs when the status changes (the old pill slides out, the new one in). */
export function AnimatedStatusPill(props: StatusPillProps) {
  return (
    <span className="relative inline-grid align-middle">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={String(props.status)}
          layout
          initial={{ opacity: 0, y: 8, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -8, scale: 0.9 }}
          transition={{ duration: 0.24, ease: EASE_OUT }}
          className="inline-flex"
        >
          <StatusPill {...props} />
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
