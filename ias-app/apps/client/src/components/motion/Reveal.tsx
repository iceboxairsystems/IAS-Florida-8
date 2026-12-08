import type { ComponentProps, ReactNode } from 'react';
import { motion } from 'motion/react';
import { riseItem, staggerParent } from '../../lib/motion';

type Tag = 'div' | 'ul' | 'ol' | 'section' | 'li' | 'article' | 'header';

const tags = {
  div: motion.div,
  ul: motion.ul,
  ol: motion.ol,
  section: motion.section,
  li: motion.li,
  article: motion.article,
  header: motion.header,
} as const;

export interface StaggerProps extends Omit<ComponentProps<typeof motion.div>, 'variants' | 'initial' | 'animate'> {
  as?: Tag;
  /** Seconds between children. Default 0.06. */
  stagger?: number;
  /** Seconds before the first child. */
  delay?: number;
  children?: ReactNode;
}

/** Container whose <Rise> children appear one after another on first paint. */
export function Stagger({ as = 'div', stagger = 0.06, delay = 0, children, ...props }: StaggerProps) {
  const Component = tags[as] as typeof motion.div;
  return (
    <Component variants={staggerParent(stagger, delay)} initial="hidden" animate="show" {...props}>
      {children}
    </Component>
  );
}

export interface RiseProps extends Omit<ComponentProps<typeof motion.div>, 'variants'> {
  as?: Tag;
  children?: ReactNode;
}

/** A card or row that rises into place (inside a <Stagger>, or alone with a short delay). */
export function Rise({ as = 'div', children, ...props }: RiseProps) {
  const Component = tags[as] as typeof motion.div;
  return (
    <Component variants={riseItem} {...props}>
      {children}
    </Component>
  );
}

/** A block that fades up on its own (no parent needed). */
export function FadeUp({ as = 'div', delay = 0, children, ...props }: RiseProps & { delay?: number }) {
  const Component = tags[as] as typeof motion.div;
  return (
    <Component
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1], delay }}
      {...props}
    >
      {children}
    </Component>
  );
}
