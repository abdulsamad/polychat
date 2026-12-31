import { useEffect, useState } from 'react';
import { useAtomValue } from 'jotai';
import { useUser } from '@/hooks/useAccount';

import { threadAtom } from '@/store';
import {
  getProviderKey,
  getVaultSnapshot,
  hasLockedKeys,
  subscribeVault,
} from '@/utils/byok-vault';
import { providerForModel } from '@/utils/model-provider';
import { getAnonymousWorkspaceAccount } from '@/utils/storage';

/**
 * Whether the open chat can send: signed in, or a key for its model's provider. Adding or removing
 * a key in Settings changes the answer, so the vault is watched.
 */
export const useCanChat = () => {
  const thread = useAtomValue(threadAtom);
  const { user } = useUser();
  const [, setVaultVersion] = useState(0);
  useEffect(() => subscribeVault(() => setVaultVersion((version) => version + 1)), []);

  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const hasByokKey = Boolean(
    thread &&
    getProviderKey(
      accountId,
      providerForModel(thread.settings.model, thread.settings.modelProvider)
    )
  );
  return {
    canChat: Boolean(user?.id) || hasByokKey,
    hasByokKey,
    /** For any provider, locked ones too. */
    hasAnyKey: getVaultSnapshot(accountId).providers.length > 0 || hasLockedKeys(accountId),
  };
};
