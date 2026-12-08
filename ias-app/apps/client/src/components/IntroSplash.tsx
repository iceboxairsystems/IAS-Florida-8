import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { LogoMark } from '@ias/ui';
import { EASE_OUT, useReduceMotion } from '../lib/motion';
import { introSeen, markIntroSeen, snowParticles } from '../lib/intro';

const DURATION_MS = 1150;
const FLAKES = snowParticles(14);

/**
 * The first time the app opens on a device: the IAS mark settles in with a
 * little Miami snow, then the welcome screen is revealed. Tap to skip; never
 * shown with "reduce motion", and never twice.
 */
export function IntroSplash() {
  const reduce = useReduceMotion();
  const [open, setOpen] = useState(() => !reduce && !introSeen());

  useEffect(() => {
    if (!open) return;
    markIntroSeen();
    const timer = window.setTimeout(() => setOpen(false), DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          role="presentation"
          aria-hidden
          onPointerDown={() => setOpen(false)}
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.28, ease: 'easeOut' } }}
          className="fixed inset-0 z-[90] grid place-items-center overflow-hidden bg-bg"
        >
          <span aria-hidden className="aurora absolute inset-0" />
          {FLAKES.map((flake, index) => (
            <motion.span
              key={index}
              initial={{ opacity: 0, y: -40, x: 0 }}
              animate={{ opacity: [0, 0.9, 0], y: 140, x: flake.drift }}
              transition={{ duration: 1.1, ease: 'easeOut', delay: flake.delay }}
              className="absolute top-[18%] rounded-full bg-primary"
              style={{ left: `${flake.x}%`, width: flake.size, height: flake.size, filter: 'blur(0.3px)' }}
            />
          ))}
          <motion.div
            initial={{ opacity: 0, scale: 0.72, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.55, ease: EASE_OUT }}
            className="relative flex flex-col items-center gap-4"
          >
            <span aria-hidden className="absolute -inset-8 rounded-full bg-primary/25 blur-3xl" />
            <span className="relative rounded-[22px] shadow-[0_30px_60px_-20px_rgb(14_165_233/0.6)]">
              <LogoMark size={88} />
            </span>
            <motion.span
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: EASE_OUT, delay: 0.3 }}
              className="relative font-display text-[1.75rem] leading-none tracking-[-0.02em] text-fg"
            >
              IAS <span className="font-mono text-[0.75rem] tracking-[0.3em] text-primary uppercase">Florida</span>
            </motion.span>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
