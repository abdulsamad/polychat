import type { ReactNode } from 'react';

import SkeletonBar from '@/components/SkeletonBar';
import { cn } from '@/utils';
import Loading from '@/loading';

/** The message box without its controls, as tall as an empty one. */
export const ComposerSkeleton = ({ className }: { className?: string }) => (
  <div
    aria-hidden="true"
    className={cn(
      'mx-auto w-full max-w-4xl rounded-[1.4rem] border border-input bg-(--glass-field) shadow-[var(--glass-shine),0_12px_36px_hsl(225_60%_10%/0.1)]',
      className
    )}>
    <div className="flex flex-col p-1.5 sm:p-2">
      <div className="flex h-13 items-center px-3">
        <SkeletonBar className="h-3 w-36" />
      </div>
      <div className="flex h-10 items-center justify-between px-2 sm:h-11 pointer-coarse:h-11">
        <SkeletonBar className="h-3 w-28" />
        <SkeletonBar className="size-9 rounded-full" />
      </div>
    </div>
  </div>
);

/** What asks to sign in, in place of the message box. Its unseen words wrap as the real ones do. */
export const SignInSkeleton = ({ className }: { className?: string }) => (
  <div
    aria-hidden="true"
    className={cn(
      'mx-auto w-full max-w-4xl rounded-2xl border border-primary/25 bg-(--glass-field) px-4 py-3 shadow-(--glass-shine)',
      className
    )}>
    <div className="flex h-9 items-center justify-between gap-4">
      <SkeletonBar className="h-3 w-40" />
      <SkeletonBar className="h-9 w-28" />
    </div>
    <div className="relative mt-3 border-t border-primary/10 pt-3 text-xs leading-5 max-sm:leading-6">
      <p className="invisible">
        Prefer to keep it private? <b className="font-medium">Use your own key</b>,{' '}
        <b className="font-medium">connect OpenRouter</b> or{' '}
        <b className="font-medium">run Ollama offline</b>. Your chats go straight from your browser
        to the provider.
      </p>
      <SkeletonBar className="absolute top-4 left-0 h-2.5 w-4/5" />
    </div>
  </div>
);

interface ChatPlaceholderProps {
  /** What stands where the message box will be. */
  box: ReactNode;
  boxClassName?: string;
}

/** The chat page until its chat has been read. */
const ChatPlaceholder = ({ box, boxClassName }: ChatPlaceholderProps) => (
  <div className="flex h-full min-h-0 flex-col">
    <Loading className="min-h-0 flex-1" />
    <div
      className={cn(
        'shrink-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pt-3',
        boxClassName
      )}>
      {box}
    </div>
  </div>
);

export default ChatPlaceholder;
