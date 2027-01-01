import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckIcon } from 'lucide-react';

import { cn } from '@/utils';

interface Saved {
  text: string;
  isFading: boolean;
}

const SAVED = 'Saved';

/**
 * A quiet "Saved", or what else was done, in the footer. A toast would cover the close button,
 * and can't be read by a screen reader while Settings is open.
 */
export const useSavedStatus = () => {
  // The word stays while it fades out, then clears, so the next save is announced again.
  const [saved, setSaved] = useState<Saved | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const showDone = useCallback((text: string) => {
    setSaved({ text, isFading: false });
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => {
        setSaved({ text, isFading: true });
        timer.current = setTimeout(() => setSaved(null), 200);
      },
      text === SAVED ? 1500 : 3000
    );
  }, []);
  const showSaved = useCallback(() => showDone(SAVED), [showDone]);

  return { saved, showSaved, showDone };
};

const line =
  'col-start-1 row-start-1 flex items-center gap-1.5 transition-[opacity,translate] duration-200 ease-[var(--ease-out)] motion-reduce:transition-[opacity]';

/** A note on how the page saves, which trades places with "Saved" after each change. */
export const SavedStatus = ({ saved, note }: { saved: Saved | null; note?: string }) => {
  const isShown = saved !== null && !saved.isFading;
  return (
    <p className="grid min-w-0 text-xs text-muted-foreground">
      <span className={cn(line, (isShown || !note) && '-translate-y-1 opacity-0')}>{note}</span>
      <span
        role="status"
        className={cn(line, 'font-medium text-foreground', !isShown && 'translate-y-1 opacity-0')}>
        {saved && (
          <>
            <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
            {saved.text}
          </>
        )}
      </span>
    </p>
  );
};
