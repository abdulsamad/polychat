import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/utils';
import Loading from '@/loading';

/** The message box without its controls, as tall as an empty one. */
const ComposerSkeleton = () => (
  <div
    aria-hidden="true"
    className="mx-auto w-full max-w-4xl rounded-[1.4rem] border border-input bg-(--glass-field) shadow-[var(--glass-shine),0_12px_36px_hsl(225_60%_10%/0.1)]">
    <div className="flex flex-col p-1.5 sm:p-2">
      <div className="flex h-13 items-center px-3">
        <Skeleton className="h-3 w-36 motion-reduce:animate-none" />
      </div>
      <div className="flex h-10 items-center justify-between px-2 sm:h-11 pointer-coarse:h-11">
        <Skeleton className="h-3 w-28 motion-reduce:animate-none" />
        <Skeleton className="size-9 rounded-full motion-reduce:animate-none" />
      </div>
    </div>
  </div>
);

/** The chat page until its chat has been read. */
const ChatPlaceholder = ({ composerClassName }: { composerClassName?: string }) => (
  <div className="flex h-full min-h-0 flex-col">
    <Loading className="min-h-0 flex-1" />
    <div
      className={cn(
        'shrink-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pt-3',
        composerClassName
      )}>
      <ComposerSkeleton />
    </div>
  </div>
);

export default ChatPlaceholder;
