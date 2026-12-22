import { useCallback } from 'react';
import { useSetAtom } from 'jotai';

import { userSettingsOpenAtom, userSettingsScrollTargetAtom } from '@/store';

/** Opens Settings at the provider keys, or at the tool keys. */
const useOpenByokSettings = (section: 'byok' | 'tools' = 'byok') => {
  const setSettingsOpen = useSetAtom(userSettingsOpenAtom);
  const setSettingsScrollTarget = useSetAtom(userSettingsScrollTargetAtom);
  return useCallback(() => {
    setSettingsScrollTarget(section);
    setSettingsOpen(true);
  }, [section, setSettingsOpen, setSettingsScrollTarget]);
};

export default useOpenByokSettings;
