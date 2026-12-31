import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/utils';

/** A bar in place of text that is still loading. The brand's own tint can't be seen on the dark glass. */
const SkeletonBar = ({ className }: { className: string }) => (
  <Skeleton className={cn('motion-reduce:animate-none dark:bg-foreground/15', className)} />
);

export default SkeletonBar;
