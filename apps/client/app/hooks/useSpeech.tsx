import { useCallback, useEffect, useRef, useState } from 'react';
import { useSetAtom, useStore } from 'jotai';
import { toast } from 'sonner';

import { configAtom, editorAtom, workspaceReadyAtom } from '@/store';
import { getLanguageTag } from '@/utils';
import { appendToDraft, textToEditorHtml } from '@/utils/editor-html';
import { getActiveWorkspaceAccount } from '@/utils/storage';
import { speechEngine, type SpeechProblem, type SpeechSession } from '@/utils/speech-to-text';

const PROBLEM_TEXT: Record<SpeechProblem, string> = {
  blocked: "The microphone is blocked. Allow it for this site in your browser's settings.",
  failed: "Voice input didn't work. Try again.",
  language: "Voice input doesn't support your language here. You can change it in Settings.",
  'no-microphone': "No microphone was found, or it can't be used right now.",
  'nothing-heard': 'Nothing was heard. Check your microphone and try again.',
  'turned-off':
    "Speech recognition is turned off in this browser, or doesn't support your language.",
  unreachable: "The speech service can't be reached. Check your connection and try again.",
};

/** Voice input into the message box, whichever engine turns the speech into text. */
const useSpeech = () => {
  const store = useStore();
  const setEditorState = useSetAtom(editorAtom);
  const [status, setStatus] = useState<'idle' | 'listening' | 'transcribing'>('idle');
  const sessionRef = useRef<SpeechSession | null>(null);

  const start = useCallback(async () => {
    if (sessionRef.current) return;
    const accountId = getActiveWorkspaceAccount();
    const session = speechEngine.listen(getLanguageTag(store.get(configAtom).language));
    sessionRef.current = session;
    setStatus('listening');

    const { text, problem } = await session.result;
    // Also when the composer is gone by now, as the draft outlives it, but never to someone else.
    // While accounts change, the draft is cleared before the active account is a new one.
    if (text && store.get(workspaceReadyAtom) && getActiveWorkspaceAccount() === accountId) {
      setEditorState((draft) => appendToDraft(draft, textToEditorHtml(text)));
    }
    if (sessionRef.current !== session) return;
    sessionRef.current = null;
    setStatus('idle');
    if (!problem) return;
    const show = problem === 'nothing-heard' ? toast.info : toast.error;
    show(PROBLEM_TEXT[problem], { id: 'voice-input' });
  }, [setEditorState, store]);

  const stop = useCallback(() => {
    if (!sessionRef.current) return;
    setStatus('transcribing');
    sessionRef.current.stop();
  }, []);

  useEffect(
    () => () => {
      const session = sessionRef.current;
      sessionRef.current = null;
      session?.stop();
    },
    []
  );

  return { status, start, stop };
};

export default useSpeech;
