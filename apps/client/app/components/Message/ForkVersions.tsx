import { useState } from 'react';
import { Link } from 'react-router';
import { MessagesSquareIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { ForkLink } from '@/utils/thread-forks';

/** The other chats that branch at this reply. */
const ForkVersions = ({ links }: { links: ForkLink[] }) => {
  const [open, setOpen] = useState(false);
  // "Chats", not "versions": regenerate is what makes another version of a reply.
  const label = `${links.length} other ${links.length === 1 ? 'chat' : 'chats'}`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-1 h-7 gap-1 rounded-full px-2 text-[11px] text-muted-foreground hover:text-foreground pointer-coarse:h-9">
          {/* Not the fork icon: that one is the Fork action, right beside this link. */}
          <MessagesSquareIcon className="size-3" />
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-1">
        <p className="px-2 py-1.5 text-xs text-muted-foreground">Other chats from this reply</p>
        <ul>
          {links.map(({ id, name }) => (
            <li key={id}>
              <Link
                to={`/${id}`}
                onClick={() => setOpen(false)}
                className="block truncate rounded-sm px-2 py-1.5 text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none">
                {name}
              </Link>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
};

export default ForkVersions;
