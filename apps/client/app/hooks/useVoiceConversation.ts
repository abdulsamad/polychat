import { useCallback, useEffect, useRef } from 'react';
import { useAtomValue, useStore } from 'jotai';
import { toast } from 'sonner';

import { threadAtom, voiceConversationAtom } from '@/store';
import { PROBLEM_TEXT } from '@/hooks/useSpeech';
import useScreenWakeLock from '@/hooks/useScreenWakeLock';
import { allowReadingLater, canReadAloud, stopReading } from '@/utils/read-aloud';
import { speechEngine } from '@/utils/speech-to-text';
import { startConversation, type ConversationControls } from '@/utils/voice-conversation';

interface Options {
  /** Whether the chat's model answers in text. */
  isTextModel: boolean;
  send: (text: string) => Promise<boolean>;
  /** Asks for a locked key first, so that nothing asks for one while the person speaks. */
  unlock: () => Promise<boolean>;
  stopReply: () => void;
}

/** The open chat's spoken conversation. It ends when the composer or the chat is left. */
const useVoiceConversation = (options: Options) => {
  const store = useStore();
  const conversation = useAtomValue(voiceConversationAtom);
  const threadId = useAtomValue(threadAtom)?.id;
  const controlsRef = useRef<ConversationControls | null>(null);
  const isStartingRef = useRef(false);
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const isAvailable = options.isTextModel && speechEngine.isSupported() && canReadAloud();
  const isOn = conversation !== null;
  useScreenWakeLock(isOn && conversation.phase !== 'paused');

  const end = useCallback(() => {
    controlsRef.current?.end();
    controlsRef.current = null;
  }, []);

  const start = useCallback(async () => {
    if (controlsRef.current || isStartingRef.current || !threadId) return;
    // Or the microphone hears what is being read.
    stopReading();
    allowReadingLater();
    isStartingRef.current = true;
    const isUnlocked = await optionsRef.current.unlock().finally(() => {
      isStartingRef.current = false;
    });
    if (!isUnlocked || store.get(threadAtom)?.id !== threadId) return;
    controlsRef.current = startConversation({
      store,
      threadId,
      send: async (text) => store.get(threadAtom)?.id === threadId && optionsRef.current.send(text),
      stopReply: () => optionsRef.current.stopReply(),
      onEnd: (problem) => {
        controlsRef.current = null;
        if (problem === 'nothing-heard') {
          toast.info('The conversation ended, as nothing was heard.', { id: 'voice-input' });
        } else if (problem) toast.error(PROBLEM_TEXT[problem], { id: 'voice-input' });
      },
    });
  }, [store, threadId]);

  const interrupt = useCallback(() => controlsRef.current?.interrupt(), []);
  const stop = useCallback(() => controlsRef.current?.stop(), []);

  useEffect(() => end, [end, threadId]);
  useEffect(() => {
    if (!isAvailable) end();
  }, [end, isAvailable]);

  return { conversation, isAvailable, isOn, start, interrupt, stop, end };
};

export default useVoiceConversation;
