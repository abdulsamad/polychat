import { ArrowDownToLineIcon, BanIcon } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

import type { FileDropState } from '@/hooks/useFileDrop';
import { cn } from '@/utils';

const ease = [0.23, 1, 0.32, 1] as const;

/**
 * Covers a drop target (a composer, the sidebar) while files are dragged to it and says what a
 * drop will do. The target must be positioned; Compare's composer also carries
 * `file-drop-target`, and the chat's has `ComposerPlace` (see app.css).
 */
const FileDropOverlay = ({
  state,
  className,
}: {
  state: FileDropState | null;
  className?: string;
}) => {
  const reduceMotion = useReducedMotion();
  const hidden = { opacity: 0, transform: reduceMotion ? 'scale(1)' : 'scale(0.98)' };

  return (
    <AnimatePresence>
      {state && (
        <motion.div
          key="file-drop"
          // Pointer-only feedback; the attach button stays the accessible way to add files.
          aria-hidden="true"
          className={cn(
            'file-drop-overlay pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-3 rounded-[inherit] bg-card/95 px-4 dark:bg-accent/95 backdrop-blur-sm',
            className
          )}
          initial={hidden}
          animate={{ opacity: 1, transform: 'scale(1)' }}
          exit={hidden}
          transition={{ duration: 0.18, ease }}>
          {/* The arrow settles into the composer a beat after the surface, pointing at the drop. */}
          <motion.span
            className={cn(
              'flex size-10 shrink-0 items-center justify-center rounded-full',
              state.refused ? 'bg-muted text-muted-foreground' : 'bg-primary/10 text-primary'
            )}
            initial={{ transform: reduceMotion ? 'translateY(0px)' : 'translateY(-6px)' }}
            animate={{ transform: 'translateY(0px)' }}
            transition={{ duration: 0.24, ease, delay: 0.04 }}>
            {state.refused ? (
              <BanIcon className="size-[18px]" />
            ) : (
              <ArrowDownToLineIcon className="size-[18px]" />
            )}
          </motion.span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-medium text-foreground">{state.title}</span>
            <span className="line-clamp-2 text-xs text-pretty text-muted-foreground">
              {state.detail}
            </span>
          </span>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default FileDropOverlay;
