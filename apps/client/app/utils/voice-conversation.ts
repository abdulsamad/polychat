import type { createStore } from 'jotai';

import {
  activeChatJobsAtom,
  cancelQueuedChatJobAtom,
  configAtom,
  editorAtom,
  pausedChatQueuesAtom,
  queuedChatJobsAtom,
  threadChatErrorsAtom,
  threadMessagesAtom,
  voiceConversationAtom,
  type ChatJob,
  type ThreadId,
  type VoiceConversation,
} from '@/store';
import { getVoiceOptions, startReading, stopReading } from '@/utils/read-aloud';
import { takeSpeech } from '@/utils/speech-text';
import { speechEngine, type SpeechProblem, type SpeechResult } from '@/utils/speech-to-text';
import type { VoiceProblem } from '@/utils/text-to-speech';
import { getVoiceInputTag, isLanguageDetected } from '@/utils/voice-input-language';
import { voiceLevel } from '@/utils/voice-level';

type Store = ReturnType<typeof createStore>;

/** Goes with a prompt sent while a conversation is on, so its reply is good to listen to. */
export const SPOKEN_REPLY_NOTE =
  '\n\n(The user is speaking and your reply will be read aloud. Answer as in a conversation: short, in plain sentences, without tables, lists or code unless they ask for them. Speech recognition may have misheard a word.)';

/** Beside those of listening: what went wrong with the reply. */
export type ConversationProblem = SpeechProblem | 'reply-failed' | 'reply-not-read';

interface ConversationOptions {
  store: Store;
  threadId: ThreadId;
  /** Sends what was said. False when it can't go, which it tells the person itself. */
  send: (text: string) => Promise<boolean>;
  /** Stops the reply that is being written. */
  stopReply: () => void;
  /** Takes words that were heard but won't be sent, so they aren't lost. */
  keep: (text: string) => void;
  /** It ended by itself. A refused prompt has no problem here, as it was told already. */
  onEnd: (problem?: ConversationProblem) => void;
}

export interface ConversationControls {
  /** Drops what is being said, or cuts the reply short, and listens again. */
  interrupt: () => void;
  /** Stops the reply being written, whether or not it is the one being read. */
  stop: () => void;
  /** Sends what was said without waiting for the pause. False if there is nothing to send. */
  sendNow: () => boolean;
  /** Ends it. A reply being written goes on, in silence. */
  end: (keepsWords?: boolean) => void;
}

/**
 * A spoken conversation in a chat: listens until the person pauses, sends that as any other prompt,
 * reads the reply aloud while it is written, and listens again. It never listens while it speaks,
 * or it would hear itself.
 */
export const startConversation = ({
  store,
  threadId,
  send,
  stopReply,
  keep,
  onEnd,
}: ConversationOptions): ConversationControls => {
  let isOver = false;
  /** Ends the step it is in. */
  let cutShort = () => {};
  let sendNow = () => false;
  let heard = '';
  /** Read or cut short, though a stopped reply takes a moment to end. */
  const done = new Set<ChatJob['id']>();
  /** The prompt whose reply is waited for or read. */
  let awaited: ChatJob | undefined;
  let spokenJobId: ChatJob['id'] | undefined;
  const getTag = () => getVoiceInputTag(store.get(configAtom));
  const show = (phase: VoiceConversation['phase']) => {
    if (!isOver) store.set(voiceConversationAtom, { threadId, phase, heard });
  };

  const isOfChat = (job: ChatJob) => job.threadId === threadId;
  /** Those that get a reply: prompts on hold wait for the person, maybe forever. */
  const getJobs = () => [
    ...store.get(activeChatJobsAtom).filter(isOfChat),
    ...(store.get(pausedChatQueuesAtom)[threadId]
      ? []
      : store.get(queuedChatJobsAtom).filter(isOfChat)),
  ];
  /** The chat's next prompt to answer, a typed one too. */
  const getJob = () => getJobs().find(({ id }) => !done.has(id));
  const watchJobs = (onChange: () => void) => {
    const stops = [activeChatJobsAtom, queuedChatJobsAtom, pausedChatQueuesAtom].map((jobs) =>
      store.sub(jobs, onChange)
    );
    return () => stops.forEach((stop) => stop());
  };
  /** A typed prompt that hasn't gone out stays: it was meant to, and its text would be lost. */
  const drop = (job: ChatJob) => {
    done.add(job.id);
    if (store.get(activeChatJobsAtom).some(({ id }) => id === job.id)) stopReply();
    else if (job.id === spokenJobId) store.set(cancelQueuedChatJobAtom, job.id);
  };

  const isTyping = () =>
    Boolean(
      store
        .get(editorAtom)
        .replace(/<[^>]*>/g, '')
        .trim()
    );
  const untilReady = () =>
    new Promise<void>((resolve) => {
      const check = () => {
        if (!isOver && !getJob()) {
          if (isTyping()) return show('paused');
          if (document.hidden) return;
        }
        stops.forEach((stop) => stop());
        document.removeEventListener('visibilitychange', check);
        resolve();
      };
      cutShort = check;
      const stops = [store.sub(editorAtom, check), watchJobs(check)];
      document.addEventListener('visibilitychange', check);
      check();
    });

  /** What was said, or no text and no problem when it was cut short or something was typed. */
  const listen = () =>
    new Promise<SpeechResult>((resolve) => {
      let isListening = true;
      let isSending = false;
      show('listening');
      const session = speechEngine.listen(getTag(), {
        untilPause: true,
        findLanguage: isLanguageDetected(store.get(configAtom)),
        onLevel: (level) => voiceLevel.set(level),
        onText: (text) => {
          if (!isListening) return;
          heard = text;
          if (!isSending) show('listening');
        },
      });
      const settle = (result: SpeechResult) => {
        if (!isListening) return;
        isListening = false;
        heard = '';
        sendNow = () => false;
        stops.forEach((stop) => stop());
        document.removeEventListener('visibilitychange', cutShort);
        resolve(result);
      };
      cutShort = () => {
        settle({ text: '' });
        session.stop();
      };
      sendNow = () => {
        if (!heard || isSending) return isSending;
        isSending = true;
        show('thinking');
        session.stop();
        return true;
      };
      const stops = [
        watchJobs(() => {
          if (getJob()) cutShort();
        }),
        store.sub(editorAtom, () => {
          if (!isTyping()) return;
          const words = heard;
          cutShort();
          if (words) keep(words);
        }),
      ];
      // Nobody expects a page they left to listen and send.
      document.addEventListener('visibilitychange', cutShort);
      void session.result.then(settle);
    });

  /** Reads the reply aloud as it is written. Resolves once all is said, or why nothing was. */
  const answer = (job: ChatJob) =>
    new Promise<VoiceProblem | undefined>((resolve) => {
      show('thinking');
      awaited = job;
      let next = 0;
      const stops: (() => void)[] = [];
      const reading = startReading(getVoiceOptions(store.get(configAtom)), (problem) => {
        stops.forEach((stop) => stop());
        awaited = undefined;
        done.add(job.id);
        resolve(problem);
      });
      cutShort = stopReading;
      const read = () => {
        const isDone = !getJobs().some(({ id }) => id === job.id);
        const { content = '' } =
          store
            .get(threadMessagesAtom)
            [threadId]?.find(({ id }) => id === job.assistantMessageId) ?? {};
        const speech = takeSpeech(content, next, isDone);
        next = speech.next;
        if (speech.utterances.length) {
          show('speaking');
          reading.say(speech.utterances);
        }
        if (isDone) reading.finish();
      };
      stops.push(store.sub(threadMessagesAtom, read), watchJobs(read));
      read();
    });

  const end = (keepsWords = false) => {
    if (isOver) return;
    const words = heard;
    isOver = true;
    cutShort();
    store.set(voiceConversationAtom, null);
    if (keepsWords && words) keep(words);
  };
  const finish = (problem?: ConversationProblem) => {
    if (isOver) return;
    end();
    onEnd(problem);
  };

  const run = async () => {
    while (!isOver) {
      const job = getJob();
      if (job) {
        const problem = await answer(job);
        if (store.get(threadChatErrorsAtom)[threadId]) return finish('reply-failed');
        if (problem) return finish('reply-not-read');
        continue;
      }
      await untilReady();
      if (isOver) return;
      if (getJob()) continue;
      const { text, problem } = await listen();
      if (isOver) return;
      if (problem && !text) return finish(problem);
      if (!text) continue;

      show('thinking');
      let isDropped = false;
      cutShort = () => {
        isDropped = true;
      };
      const earlier = new Set(getJobs().map(({ id }) => id));
      if (!(await send(text))) return finish();
      const spoken = getJobs().findLast(({ id }) => !earlier.has(id));
      spokenJobId = spoken?.id;
      if (isDropped && spoken && !isOver) drop(spoken);
    }
  };
  void run();

  return {
    interrupt: () => {
      if (awaited) drop(awaited);
      cutShort();
    },
    stop: () => {
      const active = store.get(activeChatJobsAtom).find(isOfChat);
      if (active) done.add(active.id);
      stopReply();
      if (awaited) cutShort();
    },
    sendNow: () => sendNow(),
    end,
  };
};
