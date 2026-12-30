import { useEffect, useState } from 'react';

import { voiceEngine } from '@/utils/text-to-speech';

/** The voices that can read aloud. Browsers often find theirs only a moment after they are asked. */
export const useVoices = () => {
  const [voices, setVoices] = useState(voiceEngine.getVoices);
  useEffect(() => {
    const update = () => setVoices(voiceEngine.getVoices());
    update();
    return voiceEngine.onVoicesChange(update);
  }, []);
  return voices;
};
