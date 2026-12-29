import { useState } from 'react';
import { LockKeyholeIcon } from 'lucide-react';
import { AnimatePresence } from 'motion/react';

import type { VaultKeyId } from '@/utils/byok-vault';
import { useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';
import { useVaultUnlock } from '@/hooks/useVaultUnlock';
import Glide from '@/components/Glide';
import { Button } from '@/components/ui/button';

/** Shown in a composer while a key its replies can use is saved but still locked. */
const VaultLockedChip = ({
  providers,
  glides = true,
}: {
  providers: readonly VaultKeyId[];
  /** Not in a row that moves as the prompt grows, which it would lag behind. */
  glides?: boolean;
}) => {
  const getKeyStatus = useProviderKeyStatus();
  const { requestUnlock } = useVaultUnlock();
  const [isUnlocking, setIsUnlocking] = useState(false);

  const isLocked = providers.some((provider) => getKeyStatus(provider) === 'locked');

  return (
    <AnimatePresence initial={false} mode="popLayout">
      {isLocked && (
        <Glide key="unlock" layout={glides && 'position'} className="flex">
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
        </Glide>
      )}
    </AnimatePresence>
  );
};

export default VaultLockedChip;
