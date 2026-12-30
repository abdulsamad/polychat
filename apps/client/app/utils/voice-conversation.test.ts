import './storage.test-helper';

import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { createStore } from 'jotai';

import {
  activeChatJobsAtom,
  editorAtom,
  pausedChatQueuesAtom,
  queuedChatJobsAtom,
  threadChatErrorsAtom,
  threadMessagesAtom,
  voiceConversationAtom,
  type ChatJob,
  type IMessage,
} from '@/store';
import { startConversation } from './voice-conversation';

const threadId = 'chat';
let recognitions: FakeRecognition[];
let said: string[];
let endUtterance: (() => void) | undefined;
let failUtterance: (error: string) => void;
let page: EventTarget & { hidden: boolean };

class FakeRecognition {
  isStopped = false;
  onresult?: (event: unknown) => void;
  onerror?: (event: unknown) => void;
  onend?: () => void;
  constructor() {
    recognitions.push(this);
  }
  start() {}
  stop() {
    this.isStopped = true;
    this.onend?.();
  }
  abort() {}
  hear(transcript: string) {
    this.onresult?.({ results: [[{ transcript }]] });
  }
}

class FakeUtterance {
  onend?: () => void;
  onerror?: (event: { error: string }) => void;
  constructor(readonly text: string) {}
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

const setUp = () => {
  const store = createStore();
  const sent: string[] = [];
  const ended: unknown[] = [];
  const kept: string[] = [];
  let count = 0;
  let isRefused = false;
  let isFull = false;
  const addJob = () => {
    count += 1;
    const job = {
      id: `job-${count}`,
      threadId,
      userMessageId: `prompt-${count}`,
      assistantMessageId: `reply-${count}`,
    } as ChatJob;
    store.set(isFull ? queuedChatJobsAtom : activeChatJobsAtom, (jobs) => [...jobs, job]);
    return job;
  };
  const endReply = () => store.set(activeChatJobsAtom, []);
  const stopReply = mock.fn(endReply);
  const controls = startConversation({
    store,
    threadId,
    send: async (text) => {
      if (isRefused) return false;
      sent.push(text);
      addJob();
      return true;
    },
    stopReply,
    keep: (text) => kept.push(text),
    onEnd: (problem) => ended.push(problem),
  });
  return {
    store,
    sent,
    kept,
    ended,
    controls,
    stopReply,
    addJob,
    endReply,
    refuse: () => (isRefused = true),
    /** Other chats take every place, so prompts wait. */
    fill: () => (isFull = true),
    getPhase: () => store.get(voiceConversationAtom)?.phase,
    write: (content: string, id = `reply-${count}`) =>
      store.set(threadMessagesAtom, (all) => ({
        [threadId]: [
          ...(all[threadId] ?? []).filter((message) => message.id !== id),
          { id, role: 'assistant', content } as IMessage,
        ],
      })),
    speak: async (text: string) => {
      await settle();
      recognitions.at(-1)?.hear(text);
      mock.timers.tick(1500);
      await settle();
    },
  };
};

beforeEach(() => {
  recognitions = [];
  said = [];
  endUtterance = undefined;
  page = Object.assign(new EventTarget(), { hidden: false });
  mock.timers.enable({ apis: ['setTimeout'] });
  const speechSynthesis = {
    getVoices: () => [],
    cancel: () => {},
    resume: () => {},
    speak: (utterance: FakeUtterance) => {
      said.push(utterance.text);
      endUtterance = () => utterance.onend?.();
      failUtterance = (error) => utterance.onerror?.({ error });
    },
  };
  Object.assign(globalThis, {
    document: page,
    window: { webkitSpeechRecognition: FakeRecognition, speechSynthesis },
    SpeechSynthesisUtterance: FakeUtterance,
  });
});

afterEach(() => {
  mock.timers.reset();
  Reflect.deleteProperty(globalThis, 'document');
  Reflect.deleteProperty(globalThis, 'window');
});

test('sends at a pause, reads the reply while it is written, then listens again', async () => {
  const { sent, speak, getPhase, write, endReply, controls } = setUp();
  await speak('how are you');
  assert.deepEqual(sent, ['how are you']);
  assert.equal(getPhase(), 'thinking');

  write('Fine. And');
  assert.deepEqual(said, ['Fine.']);
  assert.equal(getPhase(), 'speaking');
  write('Fine. And you');
  endReply();
  // One at a time, and not listening until the last is said.
  assert.deepEqual(said, ['Fine.']);
  endUtterance?.();
  await settle();
  assert.deepEqual(said, ['Fine.', 'And you']);
  assert.equal(recognitions.length, 1);
  endUtterance?.();
  await settle();
  assert.equal(recognitions.length, 2);
  assert.equal(getPhase(), 'listening');
  controls.end();
});

test('an interrupted reply is stopped and never said again', async () => {
  const { speak, write, controls, stopReply, getPhase, sent } = setUp();
  await speak('tell me a story');
  write('Once upon a time. There');
  // A real stop takes a moment, during which the reply still counts as running.
  stopReply.mock.mockImplementation(() => {});
  controls.interrupt();
  await settle();
  assert.equal(stopReply.mock.callCount(), 1);
  assert.equal(getPhase(), 'listening');
  write('Once upon a time. There was a king. ');
  assert.deepEqual(said, ['Once upon a time.']);
  await speak('stop');
  assert.deepEqual(sent, ['tell me a story', 'stop']);
  controls.end();
});

test('what is discarded is not sent', async () => {
  const { store, controls, sent } = setUp();
  await settle();
  recognitions[0].hear('no wait');
  assert.equal(store.get(voiceConversationAtom)?.heard, 'no wait');
  controls.interrupt();
  mock.timers.tick(5000);
  await settle();
  assert.deepEqual(sent, []);
  assert.equal(store.get(voiceConversationAtom)?.heard, '');
  assert.equal(recognitions.length, 2);
  controls.end();
});

test('ends, and says why, when the reply could not be read aloud', async () => {
  const { speak, write, ended, sent } = setUp();
  await speak('hello');
  write('Hi. And');
  failUtterance('not-allowed');
  await settle();
  assert.deepEqual(ended, ['reply-not-read']);
  assert.equal(recognitions.length, 1);
  assert.deepEqual(sent, ['hello']);
});

test('a typed prompt is answered aloud too', async () => {
  const { addJob, write, controls } = setUp();
  await settle();
  addJob();
  await settle();
  assert.equal(recognitions[0].isStopped, true);
  write('Hello there. ');
  assert.deepEqual(said, ['Hello there.']);
  controls.end();
});

test('ends by itself when nothing is said, the prompt is refused or the reply fails', async () => {
  const quiet = setUp();
  await settle();
  mock.timers.tick(30_000);
  await settle();
  assert.deepEqual(quiet.ended, ['nothing-heard']);
  assert.equal(quiet.getPhase(), undefined);

  const refused = setUp();
  refused.refuse();
  await refused.speak('hello');
  assert.deepEqual(refused.ended, [undefined]);

  const failed = setUp();
  await failed.speak('hello');
  failed.store.set(threadChatErrorsAtom, { [threadId]: { message: 'No' } as never });
  failed.endReply();
  await settle();
  assert.deepEqual(failed.ended, ['reply-failed']);
  assert.equal(failed.getPhase(), undefined);
});

test('ended by the person, it lets go of the microphone and tells nobody', async () => {
  const { controls, ended, getPhase, sent } = setUp();
  await settle();
  recognitions[0].hear('half a');
  controls.end();
  mock.timers.tick(5000);
  await settle();
  assert.equal(recognitions[0].isStopped, true);
  assert.equal(recognitions.length, 1);
  assert.equal(getPhase(), undefined);
  assert.deepEqual([ended, sent], [[], []]);
});

test('does not listen while the page is hidden', async () => {
  const { controls, sent } = setUp();
  await settle();
  recognitions[0].hear('to someone else');
  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  mock.timers.tick(5000);
  await settle();
  assert.equal(recognitions.length, 1);
  assert.deepEqual(sent, []);
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  await settle();
  assert.equal(recognitions.length, 2);
  controls.end();
});

test('interrupting takes back a spoken prompt that has not gone out', async () => {
  const { store, fill, speak, controls, stopReply, getPhase } = setUp();
  fill();
  await speak('too late');
  assert.equal(store.get(queuedChatJobsAtom).length, 1);
  controls.interrupt();
  await settle();
  assert.deepEqual(store.get(queuedChatJobsAtom), []);
  assert.equal(stopReply.mock.callCount(), 0);
  assert.equal(getPhase(), 'listening');
  controls.end();
});

test('interrupting a reply that is written leaves the next one alone, and stop stops it', async () => {
  const { store, speak, write, addJob, controls, stopReply, getPhase } = setUp();
  await speak('first');
  write('One. Two. ');
  store.set(activeChatJobsAtom, []);
  addJob();
  controls.interrupt();
  await settle();
  assert.equal(stopReply.mock.callCount(), 0);
  assert.equal(getPhase(), 'thinking');
  write('Three. ');
  assert.deepEqual(said, ['One. Two.', 'Three.']);
  controls.stop();
  await settle();
  assert.equal(stopReply.mock.callCount(), 1);
  assert.equal(getPhase(), 'listening');
  controls.end();
});

test('listens while prompts are on hold, and reads their replies once they go', async () => {
  const { store, fill, addJob, controls, getPhase } = setUp();
  store.set(pausedChatQueuesAtom, { [threadId]: 'reloaded' });
  fill();
  addJob();
  await settle();
  assert.equal(getPhase(), 'listening');
  assert.equal(recognitions.length, 1);
  store.set(pausedChatQueuesAtom, {});
  await settle();
  assert.equal(getPhase(), 'thinking');
  controls.end();
});

test('a half-typed message is never sent by speech', async () => {
  const { store, controls, sent, kept, getPhase } = setUp();
  await settle();
  recognitions[0].hear('and this');
  store.set(editorAtom, '<p>half a mess</p>');
  mock.timers.tick(5000);
  await settle();
  assert.deepEqual(sent, []);
  assert.equal(getPhase(), 'paused');
  assert.deepEqual(kept, ['and this']);
  assert.equal(recognitions.length, 1);
  store.set(editorAtom, '<p></p>');
  await settle();
  assert.equal(getPhase(), 'listening');
  assert.equal(recognitions.length, 2);
  controls.end();
});

test('goes on when the browser never says that it finished speaking', async () => {
  const { speak, write, endReply, getPhase, controls } = setUp();
  await speak('hello');
  write('Hi. ');
  endReply();
  assert.equal(getPhase(), 'speaking');
  mock.timers.tick(10_000);
  await settle();
  assert.equal(getPhase(), 'listening');
  controls.end();
});

test('sends at once when asked, and only if something was said', async () => {
  const { controls, sent, kept } = setUp();
  await settle();
  assert.equal(controls.sendNow(), false);
  recognitions[0].hear('right now');
  assert.equal(controls.sendNow(), true);
  await settle();
  assert.deepEqual(sent, ['right now']);
  assert.equal(controls.sendNow(), false);
  controls.end(true);
  assert.deepEqual(kept, []);
});

test('ending keeps the words that were not sent, and leaving the chat does not', async () => {
  const ended = setUp();
  await settle();
  recognitions[0].hear('keep me');
  ended.controls.end(true);
  assert.deepEqual(ended.kept, ['keep me']);
  const left = setUp();
  await settle();
  recognitions[1].hear('not here');
  left.controls.end();
  assert.deepEqual(left.kept, []);
});
