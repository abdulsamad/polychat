import { useEffect, useState } from 'react';
import { useUser } from '@clerk/react-router';

import { getProviderKeyStatus, subscribeVault, type ByokProvider } from '@/utils/byok-vault';
import { getAnonymousWorkspaceAccount } from '@/utils/lforage';

/** Reads each provider's key status for the signed-in account, updating as keys change. */
export const useProviderKeyStatus = () => {
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const [, setVaultVersion] = useState(0);

  useEffect(() => subscribeVault(() => setVaultVersion((version) => version + 1)), []);

  return (provider: ByokProvider) => getProviderKeyStatus(accountId, provider);
};
