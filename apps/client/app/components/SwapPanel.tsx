import { useContext, useDeferredValue, useEffect, type ReactNode } from 'react';
import { motion, PresenceContext, usePresence, useReducedMotion } from 'motion/react';

import { cn } from '@/utils';
import { ENTER, keepInScript, LEAVE } from '@/utils/swap-motion';

/**
 * One of the panels that share a place, inside an AnimatePresence in a `relative` parent. The one
 * that leaves gives up its room at once, so what is above moves with the rest of the page and not
 * after the fade.
 */
const SwapPanel = ({ children }: { children: ReactNode }) => {
  const [isPresent, remove] = usePresence();
  // The one that is there when the page opens doesn't move in.
  const isFirst = useContext(PresenceContext)?.initial === false;
  // A chat that opens is drawn first: the move would be over before anyone could see it.
  const isShown = useDeferredValue(isPresent, isFirst);
  const isStill = useReducedMotion();
  const away = { opacity: 0, y: isStill ? 0 : 8 };

  useEffect(() => {
    if (isPresent || isShown) return;
    // Motion says nothing when there is nothing left to move, as for one that never came into view.
    const timer = setTimeout(remove, LEAVE.duration * 1000);
    return () => clearTimeout(timer);
  }, [isPresent, isShown, remove]);

  return (
    <motion.div
      inert={!isPresent}
      className={cn('w-full', !isPresent && 'absolute inset-x-0 bottom-0')}
      initial={isFirst ? false : away}
      animate={isShown ? { opacity: 1, y: 0 } : away}
      transition={isShown ? ENTER : LEAVE}
      onUpdate={isStill ? keepInScript : undefined}>
      {children}
    </motion.div>
  );
};

export default SwapPanel;
