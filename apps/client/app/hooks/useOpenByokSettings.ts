import { useCallback } from 'react';

import { useSettingsPanel } from '@/hooks/useUrlPanel';

/** Opens Settings at the provider keys, or at the tool keys. */
const useOpenByokSettings = (section: 'byok' | 'tools' = 'byok') => {
  const { openSettings } = useSettingsPanel();
  return useCallback(() => openSettings(section), [openSettings, section]);
};

export default useOpenByokSettings;
