import { motion } from 'framer-motion';
import type { ReactNode } from 'react';

/**
 * Opacity-only (was `y: 8 → 0`).
 *
 * framer-motion leaves the wrapper's `transform` populated for the whole
 * animation, which makes it a stacking context. A portalled popover that opened
 * from inside the page (the notification panel, the quick-create menu, any
 * dialog) then competed with the page wrapper for paint order instead of
 * escaping it cleanly. Animating opacity creates no transform, so the wrapper
 * never becomes a stacking context.
 */
const pageVariants = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
};

const pageTransition = {
  type: 'tween' as const,
  ease: [0.25, 0.46, 0.45, 0.94] as [number, number, number, number],
  duration: 0.25,
};

export function PageTransition({ children }: { children: ReactNode }) {
  return (
    <motion.div
      variants={pageVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      transition={pageTransition}
    >
      {children}
    </motion.div>
  );
}
