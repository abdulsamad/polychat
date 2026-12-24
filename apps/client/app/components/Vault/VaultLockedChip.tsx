import { useState } from 'react';
import { LockKeyholeIcon } from 'lucide-react';

import type { VaultKeyId } from '@/utils/byok-vault';
import { useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';
import { useVaultUnlock } from '@/hooks/useVaultUnlock';
import { Button } from '@/components/ui/button';

/** Shown in a composer while a model it will send to has a saved key that is still locked. */
const VaultLockedChip = ({ providers }: { providers: readonly VaultKeyId[] }) => {
  const getKeyStatus = useProviderKeyStatus();
  const { requestUnlock } = useVaultUnlock();
  const [isUnlocking, setIsUnlocking] = useState(false);

  if (!providers.some((provider) => getKeyStatus(provider) === 'locked')) return null;

  return (
    <Button
      type="button"
      variant="ghost"
      title="Your saved keys are locked"
      aria-label="Unlock your saved keys"
      disabled={isUnlocking}
      className="h-9 shrink-0 gap-1.5 rounded-full px-3 @max-sm:px-2.5 text-sm font-medium text-muted-foreground hover:text-foreground active:scale-[0.97]"
      onClick={async () => {
        setIsUnlocking(true);
        try {
          await requestUnlock();
        } finally {
          setIsUnlocking(false);
        }
      }}>
      <LockKeyholeIcon aria-hidden="true" className="size-4" />
      {/* Only the lock in a narrow composer, which has Stop and Send to fit as well. */}
      <span className="@max-sm:hidden">Unlock</span>
    </Button>
  );
};

export default VaultLockedChip;
