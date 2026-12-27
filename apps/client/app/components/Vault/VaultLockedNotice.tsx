import { LockKeyholeIcon } from 'lucide-react';

import { useVaultUnlock } from '@/hooks/useVaultUnlock';
import { Button } from '@/components/ui/button';

/** Shown above settings that need saved keys which are still locked, with the way to unlock them. */
const VaultLockedNotice = () => {
  const { requestUnlock } = useVaultUnlock();

  return (
    <div className="flex items-center gap-3 rounded-xl border border-primary/25 bg-primary/5 px-3 py-2.5">
      <LockKeyholeIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="text-sm font-medium leading-tight">Your saved keys are locked</p>
        <p className="text-xs text-pretty text-muted-foreground">
          You can change settings now. Unlock to see them all.
        </p>
      </div>
      <Button
        type="button"
        size="sm"
        className="shrink-0 pointer-coarse:h-11"
        aria-label="Unlock your saved keys"
        onClick={() => void requestUnlock()}>
        Unlock
      </Button>
    </div>
  );
};

export default VaultLockedNotice;
