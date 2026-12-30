import { useEffect, useSyncExternalStore } from 'react';
import { useAtomValue } from 'jotai';

import { configAtom } from '@/store';
import { speechEngine } from '@/utils/speech-to-text';
import { checkPacks, getPacksState, onPacksChange } from '@/utils/speech-to-text/tinyasr/packs';
import { getVoiceInputTag } from '@/utils/voice-input-language';

/** The voice models on this device, and the one being downloaded. */
export const useVoicePacks = () => {
  const state = useSyncExternalStore(onPacksChange, getPacksState);
  useEffect(() => void checkPacks(), []);
  return state;
};

/** Whether anything can turn speech into text here, in the language the person speaks. */
export const useCanListen = () => {
  const config = useAtomValue(configAtom);
  useVoicePacks();
  return speechEngine.isSupported(getVoiceInputTag(config));
};
