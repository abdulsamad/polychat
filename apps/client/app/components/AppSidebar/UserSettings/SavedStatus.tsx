import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckIcon } from 'lucide-react';

import { cn } from '@/utils';

type Saved = 'shown' | 'fading' | null;

/** A quiet "Saved" instead of a toast for every tap or slider step. */
export const useSavedStatus = () => {
  // The word stays while it fades out, then clears, so the next save is announced again.
  const [saved, setSaved] = useState<Saved>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const showSaved = useCallback(() => {
    setSaved('shown');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setSaved('fading');
      timer.current = setTimeout(() => setSaved(null), 200);
    }, 1500);
  }, []);

  return { saved, showSaved };
};

const line =
  'col-start-1 row-start-1 flex items-center gap-1.5 transition-[opacity,translate] duration-200 ease-[var(--ease-out)] motion-reduce:transition-[opacity]';

/** A note on how the page saves, which trades places with "Saved" after each change. */
export const SavedStatus = ({ saved, note }: { saved: Saved; note?: string }) => {
  const isShown = saved === 'shown';
  return (
    <p className="grid min-w-0 text-xs text-muted-foreground">
      <span className={cn(line, (isShown || !note) && '-translate-y-1 opacity-0')}>{note}</span>
      <span
        role="status"
        className={cn(line, 'font-medium text-foreground', !isShown && 'translate-y-1 opacity-0')}>
        {saved && (
          <>
            <CheckIcon aria-hidden="true" className="size-3.5 text-primary" />
            Saved
          </>
        )}
      </span>
    </p>
  );
};
