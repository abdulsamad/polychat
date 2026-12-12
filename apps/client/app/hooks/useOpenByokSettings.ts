import { useCallback } from 'react';
import { useSetAtom } from 'jotai';

import { userSettingsOpenAtom, userSettingsScrollTargetAtom } from '@/store';

/** Opens Settings at the provider keys. */
const useOpenByokSettings = () => {
  const setSettingsOpen = useSetAtom(userSettingsOpenAtom);
  const setSettingsScrollTarget = useSetAtom(userSettingsScrollTargetAtom);
  return useCallback(() => {
    setSettingsScrollTarget('byok');
    setSettingsOpen(true);
  }, [setSettingsOpen, setSettingsScrollTarget]);
};

export default useOpenByokSettings;
