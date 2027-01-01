import { useEffect, useState, useSyncExternalStore } from 'react';
import { SaveOffIcon } from 'lucide-react';
import { toast } from 'sonner';

import { retryUnsaved } from '@/store';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { describeFailedSaves, getFailedSaves, onFailedSavesChange } from '@/utils/save-status';

/** A save that works at the next try, as during a reply, isn't worth a notice. */
const SHOW_AFTER_MS = 1000;

/** Stays under the navbar, on every page, for as long as something can't be saved. */
const SaveNotice = () => {
  const failedSaves = useSyncExternalStore(onFailedSavesChange, getFailedSaves, getFailedSaves);
  const [isShown, setIsShown] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [hasRetried, setHasRetried] = useState(false);
  const problem = describeFailedSaves(failedSaves, hasRetried);
  const hasFailed = Boolean(problem);

  useEffect(() => {
    if (!hasFailed) return;
    const timer = setTimeout(() => setIsShown(true), SHOW_AFTER_MS);
    // Space is often freed in another app or tab.
    const retry = () => {
      if (document.visibilityState === 'visible') void retryUnsaved();
    };
    document.addEventListener('visibilitychange', retry);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', retry);
      setIsShown(false);
      setHasRetried(false);
    };
  }, [hasFailed]);

  const tryAgain = async (isKeyboard: boolean) => {
    if (isRetrying) return;
    setIsRetrying(true);
    await retryUnsaved();
    setIsRetrying(false);
    if (describeFailedSaves(getFailedSaves())) {
      setHasRetried(true);
      return;
    }
    toast.success('Everything is saved');
    // The button is gone, and focus with it.
    if (isKeyboard) document.querySelector<HTMLElement>('.composer-editor')?.focus();
  };

  const shown = isShown ? problem : undefined;
  return (
    <>
      {/* Always mounted, so the notice is announced. */}
      <p role="status" className="sr-only">
        {shown && `${shown.title}. ${shown.text}`}
      </p>
      {shown && (
        <Alert
          role={undefined}
          data-no-pull
          className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-none border-x-0 border-t-0 bg-muted/60 py-2.5 sm:flex-nowrap">
          <div className="flex min-w-0 flex-1 basis-64 gap-3">
            <SaveOffIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0">
              <AlertTitle className="mb-0.5 leading-5">{shown.title}</AlertTitle>
              <AlertDescription className="text-xs leading-4 text-muted-foreground">
                {shown.text}
              </AlertDescription>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-disabled={isRetrying}
            className="ml-7 h-8 shrink-0 rounded-full sm:ml-auto pointer-coarse:h-11"
            onClick={(event) =>
              shown.needsReload ? location.reload() : void tryAgain(event.detail === 0)
            }>
            {shown.needsReload ? 'Reload' : isRetrying ? 'Trying...' : 'Try again'}
          </Button>
        </Alert>
      )}
    </>
  );
};

export default SaveNotice;
