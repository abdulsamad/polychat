import { useCallback, useEffect, useRef } from 'react';
import { useAtomValue, useStore } from 'jotai';
import { toast } from 'sonner';

import { threadAtom, voiceConversationAtom } from '@/store';
import { PROBLEM_TEXT } from '@/hooks/useSpeech';
import useScreenWakeLock from '@/hooks/useScreenWakeLock';
import { useCanListen } from '@/hooks/useVoicePacks';
import { stopReading } from '@/utils/read-aloud';
import { voiceEngine } from '@/utils/text-to-speech';
import { startConversation, type ConversationControls } from '@/utils/voice-conversation';

interface Options {
  /** Whether the chat's model answers in text. */
  isTextModel: boolean;
  send: (text: string) => Promise<boolean>;
  /** Asks for a locked key first, so that nothing asks for one while the person speaks. */
  unlock: () => Promise<boolean>;
  stopReply: () => void;
  /** Puts words that weren't sent in the composer. */
  keep: (text: string) => void;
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

  const canListen = useCanListen();
  const isAvailable =
    options.isTextModel && canListen && voiceEngine.isSupported();
  const isOn = conversation !== null;
  useScreenWakeLock(isOn && conversation.phase !== 'paused');

  const leave = useCallback(() => {
    controlsRef.current?.end();
    controlsRef.current = null;
  }, []);
  const end = useCallback(() => {
    controlsRef.current?.end(true);
    controlsRef.current = null;
  }, []);

  const start = useCallback(async () => {
    if (controlsRef.current || isStartingRef.current || !threadId) return;
    // Or the microphone hears what is being read.
    stopReading();
    voiceEngine.allowLater();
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
      keep: (text) => optionsRef.current.keep(text),
      onEnd: (problem) => {
        controlsRef.current = null;
        if (problem === 'nothing-heard') {
          toast.info('The conversation ended, as nothing was heard.', { id: 'voice-input' });
        } else if (problem === 'reply-failed') {
          toast.info('The conversation ended, as the reply failed.', { id: 'voice-input' });
        } else if (problem === 'reply-not-read') {
          toast.error("The conversation ended, as the reply couldn't be read aloud.", {
            id: 'voice-input',
          });
        } else if (problem) toast.error(PROBLEM_TEXT[problem], { id: 'voice-input' });
      },
    });
  }, [store, threadId]);

  const interrupt = useCallback(() => controlsRef.current?.interrupt(), []);
  const sendNow = useCallback(() => controlsRef.current?.sendNow() ?? false, []);
  const stop = useCallback(() => controlsRef.current?.stop(), []);

  useEffect(() => leave, [leave, threadId]);
  useEffect(() => {
    if (!isAvailable) leave();
  }, [isAvailable, leave]);

  return { conversation, isAvailable, isOn, start, interrupt, sendNow, stop, end };
};

export default useVoiceConversation;
