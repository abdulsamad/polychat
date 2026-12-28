import { useSyncExternalStore, type ReactNode } from 'react';
import clsx from 'clsx';

import { isDatabaseBlocked, onDatabaseBlockedChange } from '@/utils/db';

interface LoadingProps {
  className?: React.HtmlHTMLAttributes<HTMLDivElement>['className'];
  /** Why it isn't loading, and what to do about it. The mark then stays still. */
  notice?: string;
  action?: ReactNode;
}

// The PolyChat mark breathing softly. The 144px app icon keeps it sharp at 56px on 2x screens.
const Loading = ({ className, notice, action }: LoadingProps) => {
  const isBlocked = useSyncExternalStore(
    onDatabaseBlockedChange,
    isDatabaseBlocked,
    isDatabaseBlocked
  );
  const message = isBlocked
    ? 'PolyChat is still open in another tab with an older version. Close or reload that tab to go on.'
    : notice;
  return (
    <div
      className={clsx(
        'flex w-full flex-col items-center justify-center-safe gap-5 overflow-y-auto',
        className ?? 'h-[calc(100svh)]'
      )}
      role="status">
      <img
        src="/144x144.png"
        alt=""
        width={56}
        height={56}
        className={clsx('size-14 shrink-0', !message && 'animate-brand-pulse')}
        aria-hidden="true"
      />
      {message ? (
        <p className="max-w-sm px-6 text-center text-sm text-balance">{message}</p>
      ) : (
        <span className="sr-only">Loading PolyChat</span>
      )}
      {!isBlocked && action}
    </div>
  );
};

export default Loading;
