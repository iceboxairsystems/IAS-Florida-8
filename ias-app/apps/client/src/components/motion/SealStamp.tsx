import { motion } from 'motion/react';
import { ShieldCheck } from 'lucide-react';
import { cn } from '@ias/ui';
import { EASE_OUT, useReduceMotion } from '../../lib/motion';

export interface SealStampProps {
  /** Diameter in px. Default 96. */
  size?: number;
  /** Plays the stamp (drop + shockwave). Off: just the badge, for cards that are already sealed. */
  animate?: boolean;
  className?: string;
}

/**
 * The "sealed" mark: a shield badge that stamps down into place while a ring
 * ripples out and the dashed seal ring draws around it (~0.9 s in all).
 */
export function SealStamp({ size = 96, animate = true, className }: SealStampProps) {
  const reduce = useReduceMotion();
  const play = animate && !reduce;
  return (
    <span aria-hidden className={cn('relative grid place-items-center', className)} style={{ width: size, height: size }}>
      {play ? (
        <motion.span
          className="absolute inset-0 rounded-full border-2 border-success"
          initial={{ scale: 0.6, opacity: 0.8 }}
          animate={{ scale: 1.9, opacity: 0 }}
          transition={{ duration: 0.8, ease: EASE_OUT, delay: 0.28 }}
        />
      ) : null}
      <span className="absolute -inset-5 rounded-full bg-success/20 blur-2xl" />
      <svg viewBox="0 0 100 100" className="absolute inset-0 size-full text-success/60">
        <motion.circle
          cx="50"
          cy="50"
          r="46"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray="4 5"
          strokeLinecap="round"
          initial={play ? { pathLength: 0, rotate: -90 } : false}
          animate={{ pathLength: 1, rotate: -90 }}
          transition={{ duration: 0.7, ease: EASE_OUT, delay: 0.2 }}
          style={{ originX: '50%', originY: '50%' }}
        />
      </svg>
      <motion.span
        className="relative grid place-items-center rounded-full border border-success/35 bg-success/12 text-success shadow-[0_0_50px_-10px_rgb(52_211_153/0.7),inset_0_1px_0_rgb(255_255_255/0.25)]"
        style={{ width: size * 0.78, height: size * 0.78 }}
        initial={play ? { scale: 1.6, rotate: -14, opacity: 0 } : false}
        animate={{ scale: 1, rotate: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 16, delay: 0.05 }}
      >
        <ShieldCheck className="text-success" style={{ width: size * 0.42, height: size * 0.42 }} strokeWidth={1.6} />
      </motion.span>
    </span>
  );
}
