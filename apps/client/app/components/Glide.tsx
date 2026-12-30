import type { ComponentProps } from 'react';
import { motion, useIsPresent, useReducedMotion } from 'motion/react';

import { cn } from '@/utils';
import { ENTER, keepInScript, LEAVE, SLIDE } from '@/utils/swap-motion';

/**
 * A part of a row that stays while what is in it changes with the open chat. It glides to its place
 * as the ones beside it change. In an `AnimatePresence` with `popLayout` it fades in and out too.
 */
const Glide = ({
  className,
  move = SLIDE,
  ...props
}: ComponentProps<typeof motion.span> & { move?: typeof SLIDE }) => {
  const isStill = useReducedMotion();
  const isPresent = useIsPresent();
  return (
    <motion.span
      layout="position"
      // One that leaves still has the last chat's actions, which would act on the new chat.
      inert={!isPresent}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: isStill ? { duration: 0 } : ENTER }}
      exit={{ opacity: 0, transition: isStill ? { duration: 0 } : LEAVE }}
      transition={{ layout: isStill ? { duration: 0 } : move }}
      onUpdate={keepInScript}
      className={cn('shrink-0', className)}
      {...props}
    />
  );
};

/** For a part that is always in its row, which comes and goes as a whole. */
export const STAYS = { initial: false, exit: undefined } as const;

export default Glide;
