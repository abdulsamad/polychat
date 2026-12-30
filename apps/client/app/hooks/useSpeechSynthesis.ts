import { useCallback, useEffect } from 'react';
import { useSetAtom } from 'jotai';

import { speechPlaybackAtom } from '@/store';
import { getLanguageTag } from '@/utils';
import { canReadAloud, startReading, stopReading } from '@/utils/read-aloud';
import { splitIntoUtterances } from '@/utils/speech-text';

const useSpeechSynthesis = () => {
  const setIsSpeaking = useSetAtom(speechPlaybackAtom);

  // Asking once makes browsers load their voices.
  useEffect(() => {
    if (canReadAloud()) window.speechSynthesis.getVoices();
  }, []);

  const speak = useCallback(
    (content: string, language: string) => {
      const utterances = splitIntoUtterances(content);
      if (!canReadAloud() || !utterances.length) return;
      const reading = startReading(getLanguageTag(language), () => setIsSpeaking(false));
      setIsSpeaking(true);
      reading.say(utterances);
      reading.finish();
    },
    [setIsSpeaking]
  );

  useEffect(() => stopReading, []);

  return { speak, cancel: stopReading };
};

export default useSpeechSynthesis;
