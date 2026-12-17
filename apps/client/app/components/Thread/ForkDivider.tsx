import { Fragment } from 'react';
import { Link } from 'react-router';
import { ChevronRightIcon, GitBranchIcon } from 'lucide-react';

import { Separator } from '@/components/ui/separator';
import type { ForkLink } from '@/utils/thread-forks';

const linkClassName =
  'rounded-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Marks where a fork begins, after the copied messages, with the chats it came from. */
// As wide as a reply's text: past the avatar column, and no wider than the reply itself.
const ForkDivider = ({ lineage }: { lineage: Array<ForkLink | null> }) => (
  <div className="my-6 flex max-w-[52rem] items-center gap-3 sm:pl-[4.25rem]">
    <Separator className="flex-1" />
    <p className="flex min-w-0 max-w-[80%] flex-wrap items-center justify-center gap-x-1 gap-y-0.5 text-center text-xs text-muted-foreground">
      <GitBranchIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span>Forked from</span>
      {lineage.length ? (
        lineage.map((link, index) => (
          <Fragment key={link?.id ?? 'gone'}>
            {index > 0 && <ChevronRightIcon aria-hidden="true" className="size-3 shrink-0" />}
            {link ? (
              <Link to={`/${link.id}`} className={`${linkClassName} max-w-48 truncate`}>
                {link.name}
              </Link>
            ) : (
              <span>an earlier chat</span>
            )}
          </Fragment>
        ))
      ) : (
        <span>an earlier chat</span>
      )}
    </p>
    <Separator className="flex-1" />
  </div>
);

export default ForkDivider;
