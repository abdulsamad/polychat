import { useAtomValue } from 'jotai';
import { HatGlassesIcon } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

import { threadAtom } from '@/store';
import { useCanChat } from '@/hooks/useCanChat';
import { canToggleIncognitoAtom, useThreadForks } from '@/hooks/useThreadForks';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * Switches the open chat incognito, or back, until something is sent in it. After that a chat is
 * either saved or not, so the switch fades out.
 */
const IncognitoToggle = () => {
  const isIncognito = Boolean(useAtomValue(threadAtom)?.metadata.incognito);
  const canToggle = useAtomValue(canToggleIncognitoAtom);
  const { canChat } = useCanChat();
  const { setIncognito } = useThreadForks();
  const shouldReduceMotion = useReducedMotion();

  return (
    <AnimatePresence initial={false}>
      {canToggle && canChat && (
        <motion.div
          key="incognito-toggle"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.15, ease: 'easeOut' }}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Incognito chat"
                aria-pressed={isIncognito}
                onClick={() => void setIncognito(!isIncognito)}
                className="size-9 rounded-full transition-[color,background-color,box-shadow,scale] pointer-coarse:size-10 aria-pressed:bg-accent aria-pressed:text-foreground aria-pressed:ring-1 aria-pressed:ring-foreground/40 aria-pressed:hover:bg-accent">
                <HatGlassesIcon className="move-hat size-[18px]" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {isIncognito ? 'Turn off incognito' : 'Turn on incognito'}
            </TooltipContent>
          </Tooltip>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default IncognitoToggle;
