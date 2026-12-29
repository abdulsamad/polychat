import type { ComponentProps, ReactNode } from 'react';
import { InfoIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/utils';

/** Detail that would make a line long, behind an icon beside what it is about. */
const InfoBox = ({
  label,
  side,
  className,
  children,
}: {
  label: string;
  side?: ComponentProps<typeof PopoverContent>['side'];
  className?: string;
  children: ReactNode;
}) => (
  <Popover>
    <PopoverTrigger asChild>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={label}
        className={cn(
          'relative -my-2 size-6 text-muted-foreground pointer-coarse:-my-3.5 pointer-coarse:size-11',
          className
        )}>
        <InfoIcon aria-hidden="true" />
      </Button>
    </PopoverTrigger>
    <PopoverContent
      side={side}
      align="start"
      collisionPadding={12}
      aria-label={label}
      className="w-72 max-w-[calc(100vw-1.5rem)] p-3 text-xs motion-reduce:animate-none">
      {children}
    </PopoverContent>
  </Popover>
);

export default InfoBox;
