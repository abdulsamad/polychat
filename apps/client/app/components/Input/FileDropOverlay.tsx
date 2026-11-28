import { createPortal } from 'react-dom';
import { ArrowDownToLineIcon, BanIcon } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

import type { FileDropState } from '@/hooks/useFileDrop';
import { cn } from '@/utils';

const ease = [0.23, 1, 0.32, 1] as const;

/**
 * Covers a composer while files are dragged over the page and says what a drop will do. The
 * composer itself must be `relative` and carry `file-drop-target` (see app.css).
 */
const FileDropOverlay = ({ state }: { state: FileDropState | null }) => {
  const reduceMotion = useReducedMotion();
  const hidden = { opacity: 0, transform: reduceMotion ? 'scale(1)' : 'scale(0.98)' };

  return (
    <>
      {/* While files are dragged, this clear layer is the only drop target. A drop or leave aimed
          at an element React has since removed would never reach the window and would leave the
          drag stuck, or let the browser open the file. */}
      {state &&
        createPortal(<div aria-hidden="true" className="fixed inset-0 z-[100]" />, document.body)}
      <AnimatePresence>
        {state && (
          <motion.div
            key="file-drop"
            // Pointer-only feedback; the attach button stays the accessible way to add files.
            aria-hidden="true"
            className="file-drop-overlay pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-3 rounded-[inherit] bg-card/95 px-4 backdrop-blur-sm"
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
    </>
  );
};

export default FileDropOverlay;
