import { useSyncExternalStore } from 'react';
import clsx from 'clsx';

import { isDatabaseBlocked, onDatabaseBlockedChange } from '@/utils/db';

interface LoadingProps {
  className?: React.HtmlHTMLAttributes<HTMLDivElement>['className'];
}

// The PolyChat mark breathing softly. The 144px app icon keeps it sharp at 56px on 2x screens.
const Loading = ({ className }: LoadingProps) => {
  const isBlocked = useSyncExternalStore(
    onDatabaseBlockedChange,
    isDatabaseBlocked,
    isDatabaseBlocked
  );
  return (
    <div
      className={clsx(
        'flex h-[calc(100svh)] w-full flex-col items-center justify-center gap-5',
        className
      )}
      role="status">
      <img
        src="/144x144.png"
        alt=""
        width={56}
        height={56}
        className="size-14 animate-brand-pulse"
        aria-hidden="true"
      />
      <span className="sr-only">Loading PolyChat</span>
      {isBlocked && (
        <p className="max-w-sm px-6 text-center text-sm text-balance">
          PolyChat is still open in another tab with an older version. Close or reload that tab to
          go on.
        </p>
      )}
    </div>
  );
};

export default Loading;
