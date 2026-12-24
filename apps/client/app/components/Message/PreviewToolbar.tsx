import type { ComponentProps, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { cn } from '@/utils';

/** The bar under a code preview, in the code block's colors. */
export const Toolbar = ({ children }: { children: ReactNode }) => (
  <div className="flex items-center justify-end gap-1 border-t border-code-foreground/10 bg-code-header px-2.5 py-1 pointer-coarse:gap-0 pointer-coarse:py-0 pointer-coarse:pr-1 sm:px-3">
    {children}
  </div>
);

export const ToolbarButton = ({ className, ...props }: ComponentProps<typeof Button>) => (
  <Button
    type="button"
    variant="ghost"
    size="sm"
    className={cn(
      'h-7 shrink-0 px-2 pointer-coarse:h-11 pointer-coarse:min-w-11 text-xs text-code-foreground hover:bg-code-foreground/10 hover:text-code-foreground',
      className
    )}
    {...props}
  />
);
