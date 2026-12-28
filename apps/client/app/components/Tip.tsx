import { useState, type ReactNode } from 'react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * A tooltip for an icon button, in place of the browser's `title`. The button still needs its own
 * `aria-label`. Needs a `TooltipProvider` above it, which sets the delay.
 */
export const Tip = ({
  text,
  side,
  children,
}: {
  text: string;
  side?: 'top' | 'bottom' | 'left' | 'right';
  children: ReactNode;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        asChild
        // Only Tab shows it, not focus given back by code: that would need an Escape of its own.
        onFocus={(event) => event.preventDefault()}
        onKeyUp={(event) => {
          if (event.key === 'Tab') setOpen(true);
        }}>
        {children}
      </TooltipTrigger>
      <TooltipContent
        side={side}
        className="origin-(--radix-tooltip-content-transform-origin) data-[state=instant-open]:animate-none">
        {text}
      </TooltipContent>
    </Tooltip>
  );
};
