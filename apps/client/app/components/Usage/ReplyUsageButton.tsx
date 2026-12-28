import { useState } from 'react';
import { ChevronDownIcon } from 'lucide-react';

import UsageCard from './UsageCard';

/** What a reply used, in a word or two, which opens the rest. */
const ReplyUsageButton = ({ replyId, label }: { replyId: string; label: string }) => {
  const [open, setOpen] = useState(false);
  return (
    <UsageCard replyId={replyId} align="start" open={open} onOpenChange={setOpen}>
      {/* Taller to a finger than it looks. */}
      <button
        type="button"
        className="group/usage relative -ml-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-1 tabular-nums outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-muted aria-expanded:text-foreground contrast-more:text-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-2.5">
        {label}
        <span className="sr-only"> - usage details</span>
        <ChevronDownIcon
          aria-hidden="true"
          className="size-3 transition-transform duration-150 ease-[var(--ease-out)] group-aria-expanded/usage:rotate-180 motion-reduce:transition-none"
        />
      </button>
    </UsageCard>
  );
};

export default ReplyUsageButton;
