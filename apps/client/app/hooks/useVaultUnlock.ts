import { useCallback } from 'react';
import { useSetAtom } from 'jotai';
import { useUser } from '@clerk/react-router';
import { toast } from 'sonner';

import { vaultUnlockRequestAtom } from '@/store';
import {
  getProviderKeyStatus,
  getVaultUnlockMethods,
  isToolKey,
  isVaultUnlocked,
  unlockWithPasskey,
  VaultError,
  type VaultKeyId,
} from '@/utils/byok-vault';
import { getAnonymousWorkspaceAccount } from '@/utils/lforage';
import useOpenByokSettings from '@/hooks/useOpenByokSettings';

// Shared by every caller, so a double press or two blocked sends open one prompt.
let pendingUnlock: Promise<boolean> | null = null;

/**
 * Unlocks saved keys on demand. With a passkey, the press that needed the keys opens the
 * passkey prompt directly; the unlock dialog appears only if that does not work, or when the
 * keys use a passphrase. Resolves true once the keys are unlocked.
 */
export const useVaultUnlock = () => {
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const setRequest = useSetAtom(vaultUnlockRequestAtom);
  const openByokSettings = useOpenByokSettings();

  const requestUnlock = useCallback(
    (reason?: string) => {
      if (isVaultUnlocked(accountId)) return Promise.resolve(true);
      pendingUnlock ??= (async () => {
        const methods = await getVaultUnlockMethods(accountId);
        if (!methods) {
          // Removed elsewhere, such as another tab. Reading it updated the key status.
          toast.error('Your saved keys were cleared. Add your key again to keep using it.', {
            action: { label: 'Open settings', onClick: openByokSettings },
          });
          return false;
        }
        let error: VaultError | undefined;
        if (methods.passkeys.length) {
          try {
            await unlockWithPasskey(accountId);
            return true;
          } catch (caught) {
            error =
              caught instanceof VaultError
                ? caught
                : new VaultError('failed', 'Your keys could not be unlocked.');
            if (error.code === 'busy') return false;
          }
        }
        return new Promise<boolean>((resolve) =>
          setRequest({ id: crypto.randomUUID(), accountId, reason, error, resolve })
        );
      })().finally(() => {
        pendingUnlock = null;
      });
      return pendingUnlock;
    },
    [accountId, openByokSettings, setRequest]
  );

  /** True when none of these providers has a locked key, or once the keys are unlocked. */
  const unlockProviders = useCallback(
    (providers: VaultKeyId[]) => {
      const locked = providers.filter(
        (provider) => getProviderKeyStatus(accountId, provider) === 'locked'
      );
      if (!locked.length) return Promise.resolve(true);
      // The model's own key works, so say what else the request needs.
      return requestUnlock(
        locked.every(isToolKey) ? 'Web search needs your saved Firecrawl key.' : undefined
      );
    },
    [accountId, requestUnlock]
  );

  return { requestUnlock, unlockProviders };
};
