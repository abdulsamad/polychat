import { useCallback } from 'react';

import { useSettingsPanel } from '@/hooks/useUrlPanel';

/** Opens Settings at the provider keys, the tool keys or the new chat defaults. */
const useOpenByokSettings = (section: 'byok' | 'tools' | 'defaults' = 'byok') => {
  const { openSettings } = useSettingsPanel();
  return useCallback(() => openSettings(section), [openSettings, section]);
};

export default useOpenByokSettings;
