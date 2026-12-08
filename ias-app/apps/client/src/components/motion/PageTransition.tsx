import { AnimatePresence, motion } from 'motion/react';
import { useLocation, useOutlet } from 'react-router';
import { pageKey, pageVariants } from '../../lib/motion';

/**
 * The shared page change inside the signed-in shell: the old screen fades out
 * (120 ms), the page scrolls back to the top, and the new one fades and slides
 * up into place (200 ms). Keyed by the path, so switching tabs through the
 * query string neither replays it nor loses the scroll position.
 */
export function PageTransition() {
  const outlet = useOutlet();
  const location = useLocation();
  return (
    <AnimatePresence mode="wait" initial={false} onExitComplete={() => window.scrollTo({ top: 0 })}>
      <motion.div
        key={pageKey(location)}
        variants={pageVariants}
        initial="initial"
        animate="enter"
        exit="exit"
        className="min-w-0"
      >
        {outlet}
      </motion.div>
    </AnimatePresence>
  );
}
