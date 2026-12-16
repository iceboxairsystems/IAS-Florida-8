import { useLayoutEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { useLocation, useOutlet } from 'react-router';
import { pageKey, pageVariants } from '../../lib/motion';

/**
 * The shared page change inside the signed-in shell: the new screen fades and slides up into
 * place (200 ms) and the page starts at the top. There is no exit animation: the next screen
 * takes over at once, as in the team app. Waiting for the old screen to fade out first
 * (AnimatePresence mode="wait") could leave the production build on the old screen, for
 * example after "Approve and sign". Keyed by the path, so switching tabs through the query
 * string neither replays it nor loses the scroll position.
 */
export function PageTransition() {
  const outlet = useOutlet();
  const location = useLocation();
  const key = pageKey(location);
  // The first screen after a load appears without animation (as before); later ones animate in.
  const first = useRef(true);
  const animateIn = !first.current;
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo({ top: 0 });
  }, [key]);
  return (
    <motion.div
      key={key}
      variants={pageVariants}
      initial={animateIn ? 'initial' : false}
      animate="enter"
      className="min-w-0"
    >
      {outlet}
    </motion.div>
  );
}
