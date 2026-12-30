import { useCallback, useEffect, useRef } from 'react';
import { useAtom, useSetAtom, useStore } from 'jotai';
import { toast } from 'sonner';

import {
  configAtom,
  dictatedTextAtom,
  editorAtom,
  voiceInputAtom,
  workspaceReadyAtom,
} from '@/store';
import { appendToDraft, textToEditorHtml } from '@/utils/editor-html';
import { getActiveWorkspaceAccount } from '@/utils/storage';
import { speechEngine, type SpeechProblem, type SpeechSession } from '@/utils/speech-to-text';
import { getVoiceInputTag, isLanguageDetected } from '@/utils/voice-input-language';
import { voiceLevel } from '@/utils/voice-level';

export const PROBLEM_TEXT: Record<SpeechProblem, string> = {
  blocked: "The microphone is blocked. Allow it for this site in your browser's settings.",
  'download-gone':
    'The voice download is gone from this browser. Get it again, or turn it off, in Settings.',
  failed: "Voice input didn't work. Try again.",
  language: "Voice input doesn't support your language here. You can change it in Settings.",
  'no-microphone': "No microphone was found, or it can't be used right now.",
  'nothing-heard': 'Nothing was heard. Check your microphone and try again.',
  'turned-off':
    "Speech recognition is turned off in this browser, or doesn't support your language.",
  unreachable: "The speech service can't be reached. Check your connection and try again.",
};

const waitForWorkspace = (store: ReturnType<typeof useStore>) =>
  new Promise<void>((resolve) => {
    const unsubscribe = store.sub(workspaceReadyAtom, () => {
      if (!store.get(workspaceReadyAtom)) return;
      unsubscribe();
      resolve();
    });
  });

/** Voice input into the message box, whichever engine turns the speech into text. */
const useSpeech = () => {
  const store = useStore();
  const setEditorState = useSetAtom(editorAtom);
  const [status, setStatus] = useAtom(voiceInputAtom);
  const sessionRef = useRef<SpeechSession | null>(null);

  const start = useCallback(async () => {
    if (sessionRef.current) return;
    const accountId = getActiveWorkspaceAccount();
    const config = store.get(configAtom);
    const session = speechEngine.listen(getVoiceInputTag(config), {
      findLanguage: isLanguageDetected(config),
      onLevel: (level) => voiceLevel.set(level),
      onText: (heard) => {
        if (sessionRef.current === session) store.set(dictatedTextAtom, heard);
      },
    });
    sessionRef.current = session;
    store.set(dictatedTextAtom, '');
    setStatus('listening');

    const { text, problem } = await session.result;
    if (sessionRef.current === session) {
      sessionRef.current = null;
      setStatus('idle');
      const show = problem === 'nothing-heard' ? toast.info : toast.error;
      if (problem) show(PROBLEM_TEXT[problem], { id: 'voice-input' });
    }
    if (!text) return;
    // The composer may be gone by now, but the draft outlives it. A workspace that is loading may
    // turn out to be someone else's, who must not get this text.
    if (!store.get(workspaceReadyAtom)) await waitForWorkspace(store);
    if (getActiveWorkspaceAccount() !== accountId) return;
    setEditorState((draft) => appendToDraft(draft, textToEditorHtml(text)));
  }, [setEditorState, setStatus, store]);

  const stop = useCallback(() => {
    if (!sessionRef.current) return;
    setStatus('transcribing');
    sessionRef.current.stop();
  }, [setStatus]);

  useEffect(
    () => () => {
      const session = sessionRef.current;
      sessionRef.current = null;
      session?.stop();
      setStatus('idle');
    },
    [setStatus]
  );

  return { status, start, stop };
};

export default useSpeech;
