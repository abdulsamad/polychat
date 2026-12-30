import { useCallback, useEffect } from 'react';
import { useSetAtom, useStore } from 'jotai';
import { toast } from 'sonner';

import { configAtom, speechPlaybackAtom, type IConfig } from '@/store';
import {
  getVoiceOptions,
  READ_ALOUD_PROBLEM_TEXT,
  startReading,
  stopReading,
} from '@/utils/read-aloud';
import { splitIntoUtterances } from '@/utils/speech-text';
import { voiceEngine } from '@/utils/text-to-speech';

const useSpeechSynthesis = () => {
  const store = useStore();
  const setIsSpeaking = useSetAtom(speechPlaybackAtom);

  // Asking once makes browsers load their voices.
  useEffect(() => void voiceEngine.getVoices(), []);

  const speak = useCallback(
    (content: string, language: IConfig['language']) => {
      const utterances = splitIntoUtterances(content);
      if (!voiceEngine.isSupported() || !utterances.length) return;
      const options = getVoiceOptions({ ...store.get(configAtom), language });
      const reading = startReading(options, (problem) => {
        setIsSpeaking(false);
        if (problem) toast.error(READ_ALOUD_PROBLEM_TEXT[problem], { id: 'read-aloud' });
      });
      setIsSpeaking(true);
      reading.say(utterances);
      reading.finish();
    },
    [setIsSpeaking, store]
  );

  useEffect(() => stopReading, []);

  return { speak, cancel: stopReading };
};

export default useSpeechSynthesis;
