import { useSetAtom } from 'jotai';
import { KeyRoundIcon, XIcon } from 'lucide-react';

import { byokHintAtom } from '@/store';
import { Button } from '@/components/ui/button';
import useOpenByokSettings from '@/hooks/useOpenByokSettings';

/**
 * A one-time note under the first free reply about what an own key adds. It stays until it is
 * dismissed or a key is added, so it never times out while the user is reading.
 */
const ByokHint = () => {
  const setByokHint = useSetAtom(byokHintAtom);
  const openByokSettings = useOpenByokSettings();

  return (
    <aside
      aria-label="Use your own key"
      className="-mt-2 mb-5 w-full max-w-[52rem] sm:pl-[4.25rem]">
      <div className="flex items-start gap-3 rounded-xl border border-border/70 bg-muted/30 px-3 py-2.5 text-sm">
        <KeyRoundIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
          <p className="text-muted-foreground">
            Want more? Your own key adds more models, image and video generation, web search, and
            longer chat history.
          </p>
          <Button type="button" size="sm" variant="outline" onClick={openByokSettings}>
            Add your own key
          </Button>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="-mr-1 -mt-1 size-8 shrink-0 text-muted-foreground"
          aria-label="Dismiss"
          onClick={() => setByokHint(null)}>
          <XIcon />
        </Button>
      </div>
    </aside>
  );
};

export default ByokHint;
