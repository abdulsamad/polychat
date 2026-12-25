import type { ReactNode } from 'react';
import { ChevronDownIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

const Fold = ({ label, children }: { label: string; children: ReactNode }) => (
  <Collapsible className="w-full min-w-0">
    <CollapsibleTrigger asChild>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="group -ml-3 h-8 gap-1.5 text-muted-foreground hover:text-foreground pointer-coarse:h-11">
        {label}
        <ChevronDownIcon
          aria-hidden="true"
          className="size-3.5 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
        />
      </Button>
    </CollapsibleTrigger>
    <CollapsibleContent className="flex min-w-0 flex-col gap-4 pt-2">{children}</CollapsibleContent>
  </Collapsible>
);

export default Fold;
