import { Loader2Icon } from 'lucide-react';

import { cn } from '@/utils';

// shadcn/ui Spinner. Pass aria-hidden="true" where nearby text already says what is loading.
function Spinner({ className, ...props }: React.ComponentProps<'svg'>) {
  return (
    <Loader2Icon
      role="status"
      aria-label="Loading"
      className={cn('size-4 animate-spin', className)}
      {...props}
    />
  );
}

export { Spinner };
