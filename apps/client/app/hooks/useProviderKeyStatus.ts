import { useEffect, useState, useSyncExternalStore } from 'react';
import { useUser } from '@clerk/react-router';

import {
  getProviderKeyStatus,
  getVaultSnapshot,
  hasLockedKeys,
  hasVault,
  subscribeVault,
  type VaultKeyId,
} from '@/utils/byok-vault';
import { getAnonymousWorkspaceAccount } from '@/utils/storage';

/** Reads each provider's key status for the signed-in account, updating as keys change. */
export const useProviderKeyStatus = () => {
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const [, setVaultVersion] = useState(0);

  useEffect(() => subscribeVault(() => setVaultVersion((version) => version + 1)), []);

  return (provider: VaultKeyId) => getProviderKeyStatus(accountId, provider);
};

/** Whether the person has a key or Ollama, locked ones too. Undefined until that is known. */
export const useHasProviderKey = () => {
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const [knownAccount, setKnownAccount] = useState<string>();
  const hasKey = useSyncExternalStore(
    subscribeVault,
    () => getVaultSnapshot(accountId).providers.length > 0 || hasLockedKeys(accountId)
  );

  useEffect(() => {
    let isCurrent = true;
    // This also reads which keys are saved.
    hasVault(accountId)
      .catch((error) => console.error('Failed to look for saved keys', error))
      .finally(() => isCurrent && setKnownAccount(accountId));
    return () => {
      isCurrent = false;
    };
  }, [accountId]);

  return hasKey || (knownAccount === accountId ? false : undefined);
};
