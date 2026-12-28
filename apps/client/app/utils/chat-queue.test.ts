// Bundle with esbuild, then run node's test runner:
//   esbuild apps/client/app/utils/chat-queue.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' \
//     --outfile=/tmp/chat-queue.test.mjs
//   node --test /tmp/chat-queue.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore } from 'jotai';

import {
  activeChatJobsAtom,
  cancelQueuedChatJobAtom,
  defaultConfig,
  dequeueNextChatJobAtom,
  endChatJobAtom,
  chatsBusyElsewhereAtom,
  giveUpChatAtom,
  MAX_ACTIVE_CHATS,
  documentMessageAtom,
  earlierFilesAtom,
  setLeftOutAtom,
  toPromptMessage,
  enqueueChatJobAtom,
  getDefaultThread,
  getSettingsForModel,
  pauseChatQueueAtom,
  pausedChatQueuesAtom,
  queuedChatJobsAtom,
  interruptPendingRequests,
  moveWaitingPromptsAtom,
  removeThreadMessageAtom,
  resetChatQueueAtom,
  resumeChatQueueAtom,
  threadAtom,
  threadChatErrorsAtom,
  threadChatStateAtom,
  threadMessagesAtom,
  updateVideoReplyAtom,
  upsertThreadMessageAtom,
  type ChatJob,
  type IMessage,
} from '@/store';

import type { ModelOption } from '@/hooks/useByokModelAvailability';
import {
  abortAllStreams,
  abortThreadStream,
  clearActiveStream,
  createJobStarter,
  discardThreadStream,
  endUnsentRequest,
  isDiscardedStream,
  registerActiveStream,
} from '@/utils/chat-stream-registry';
import { getRetryRun } from '@/utils/retry-run';

const job = (thread: ReturnType<typeof getDefaultThread>, id: string, messages: IMessage[] = []) =>
  ({
    id,
    accountId: 'account',
    threadId: thread.id,
    prompt: `prompt ${id}`,
    imageAttachments: [],
    userMessageId: id,
    assistantMessageId: `${id}-reply`,
    thread,
    messages,
    config: defaultConfig,
    createdAt: 1,
  }) as unknown as ChatJob;

const reply = (store: ReturnType<typeof createStore>, of: ChatJob) =>
  store.set(upsertThreadMessageAtom, {
    threadId: of.threadId,
    message: {
      id: of.assistantMessageId,
      role: 'assistant',
      type: 'text',
      content: `reply to ${of.id}`,
      metadata: { model: of.thread.settings.model, profile: null, timestamp: 2, requestId: of.id },
    },
  });

/** What the queue runner does when replies end: every chat's, or one's. */
const finish = (store: ReturnType<typeof createStore>, thread?: { id: string }) =>
  store
    .get(activeChatJobsAtom)
    .filter(({ threadId }) => !thread || threadId === thread.id)
    .forEach((job) => store.set(endChatJobAtom, job));

test('a chat queues follow-ups behind its own reply, and each starts with the replies before it', () => {
  const store = createStore();
  const thread = getDefaultThread();
  const first = job(thread, 'q1');

  assert.equal(store.set(enqueueChatJobAtom, first), true);
  store.set(dequeueNextChatJobAtom);
  assert.equal(store.get(activeChatJobsAtom)[0]?.id, 'q1');

  // Written while the first reply streams: it waits, marked queued.
  const followUp = job(thread, 'q2', store.get(threadMessagesAtom)[thread.id]);
  assert.equal(store.set(enqueueChatJobAtom, followUp), true);
  const waiting = store.get(threadMessagesAtom)[thread.id].find(({ id }) => id === followUp.id);
  assert.equal(waiting?.metadata.requestState, 'queued');

  // The reply lands between the two prompts.
  reply(store, first);
  assert.deepEqual(
    store.get(threadMessagesAtom)[thread.id].map(({ id }) => id),
    ['q1', 'q1-reply', 'q2']
  );

  finish(store);
  store.set(dequeueNextChatJobAtom);
  const active = store.get(activeChatJobsAtom)[0];
  assert.equal(active?.id, 'q2');
  // Sent with the reply it was queued behind, not the copy taken when it was queued.
  assert.deepEqual(
    active?.messages.map(({ id }) => id),
    ['q1', 'q1-reply']
  );
});

test("a paused chat's prompts wait while other chats go ahead, until resumed", () => {
  const store = createStore();
  const paused = getDefaultThread();
  const other = getDefaultThread();

  store.set(enqueueChatJobAtom, job(paused, 'p1'));
  store.set(dequeueNextChatJobAtom);
  store.set(enqueueChatJobAtom, job(paused, 'p2'));
  store.set(enqueueChatJobAtom, job(other, 'o1'));

  // The reply was stopped or failed.
  store.set(pauseChatQueueAtom, paused.id, 'stopped');
  finish(store);
  assert.equal(store.get(threadChatStateAtom)[paused.id]?.paused, true);

  store.set(dequeueNextChatJobAtom);
  assert.equal(store.get(activeChatJobsAtom)[0]?.id, 'o1');
  finish(store);
  store.set(dequeueNextChatJobAtom);
  assert.equal(store.get(activeChatJobsAtom).length, 0);

  store.set(resumeChatQueueAtom, paused.id);
  store.set(dequeueNextChatJobAtom);
  assert.equal(store.get(activeChatJobsAtom)[0]?.id, 'p2');
});

test('sending another prompt resumes a paused chat, its waiting prompts first', () => {
  const store = createStore();
  const thread = getDefaultThread();

  store.set(enqueueChatJobAtom, job(thread, 'a'));
  store.set(dequeueNextChatJobAtom);
  store.set(enqueueChatJobAtom, job(thread, 'b'));
  store.set(pauseChatQueueAtom, thread.id, 'stopped');
  finish(store);

  store.set(enqueueChatJobAtom, job(thread, 'c'));
  assert.deepEqual(store.get(pausedChatQueuesAtom), {});
  store.set(dequeueNextChatJobAtom);
  assert.equal(store.get(activeChatJobsAtom)[0]?.id, 'b');
});

test('pausing needs something waiting, and cancelling the last waiting prompt ends the pause', () => {
  const store = createStore();
  const thread = getDefaultThread();

  store.set(pauseChatQueueAtom, thread.id, 'stopped');
  assert.deepEqual(store.get(pausedChatQueuesAtom), {});

  store.set(enqueueChatJobAtom, job(thread, 'x'));
  store.set(dequeueNextChatJobAtom);
  store.set(enqueueChatJobAtom, job(thread, 'y'));
  store.set(enqueueChatJobAtom, job(thread, 'z'));
  store.set(pauseChatQueueAtom, thread.id, 'stopped');
  finish(store);

  // Cancelled by id, so the later prompt can go while an earlier one stays.
  assert.equal(store.set(cancelQueuedChatJobAtom, 'z' as ChatJob['id'])?.prompt, 'prompt z');
  assert.deepEqual(
    store.get(queuedChatJobsAtom).map(({ id }) => id),
    ['y']
  );
  assert.equal(
    store.get(threadMessagesAtom)[thread.id].some(({ id }) => id === ('z' as string)),
    false
  );
  assert.equal(store.get(pausedChatQueuesAtom)[thread.id], 'stopped');

  store.set(cancelQueuedChatJobAtom, 'y' as ChatJob['id']);
  assert.deepEqual(store.get(pausedChatQueuesAtom), {});
  assert.equal(store.set(cancelQueuedChatJobAtom, 'y' as ChatJob['id']), null);
});

test('a failed prompt sent again goes in place, ahead of the prompts waiting after it', () => {
  const store = createStore();
  const thread = getDefaultThread();
  const other = getDefaultThread();

  store.set(enqueueChatJobAtom, job(thread, 'failed'));
  store.set(dequeueNextChatJobAtom);
  store.set(enqueueChatJobAtom, job(other, 'elsewhere'));
  store.set(enqueueChatJobAtom, job(thread, 'next'));
  store.set(pauseChatQueueAtom, thread.id, 'stopped');
  finish(store);

  // Retry reuses the failed prompt's message, with a new request.
  const retry = {
    ...job(thread, 'retry'),
    userMessageId: 'failed' as ChatJob['userMessageId'],
  } as ChatJob;
  store.set(enqueueChatJobAtom, retry, { ahead: true });
  assert.deepEqual(
    store.get(queuedChatJobsAtom).map(({ id }) => id),
    ['elsewhere', 'retry', 'next']
  );
  assert.deepEqual(
    store.get(threadMessagesAtom)[thread.id].map(({ id }) => id),
    ['failed', 'next']
  );

  store.set(dequeueNextChatJobAtom);
  finish(store);
  store.set(dequeueNextChatJobAtom);
  assert.equal(store.get(activeChatJobsAtom)[0]?.id, 'retry');
  assert.deepEqual(store.get(activeChatJobsAtom)[0]?.messages, []);
});

test('files are offered again only once the prompt they went with has a reply', () => {
  const store = createStore();
  const thread = getDefaultThread();
  store.set(threadAtom, thread);
  const attach = (id: string, name: string, mediaType: string) => ({
    ...job(thread, id),
    imageAttachments: [{ id: name, name, mediaType, size: 1, dataUrl: '' }],
  });
  const names = () => store.get(earlierFilesAtom).map(({ name }) => name);

  const first = attach('q1', 'lease.pdf', 'application/pdf');
  store.set(enqueueChatJobAtom, first);
  store.set(dequeueNextChatJobAtom);
  assert.deepEqual(names(), []);
  reply(store, first);
  assert.deepEqual(names(), ['lease.pdf']);

  // Still waiting, so there is nothing to attach again yet.
  store.set(enqueueChatJobAtom, attach('q2', 'notes.txt', 'text/plain'));
  assert.deepEqual(names(), ['lease.pdf']);
  finish(store);
  // Pictures are left out.
  const third = attach('q3', 'cat.png', 'image/png');
  store.set(enqueueChatJobAtom, third);
  reply(store, third);
  assert.deepEqual(names(), ['notes.txt']);

  // One that failed doesn't go along, so it is offered at once, and no more once it is sent again.
  const failed = attach('q4', 'plan.txt', 'text/plain');
  store.set(enqueueChatJobAtom, failed);
  const setState = (requestState: 'failed' | 'queued') => {
    const message = store.get(threadMessagesAtom)[thread.id].at(-1)!;
    store.set(upsertThreadMessageAtom, {
      threadId: thread.id,
      message: { ...message, metadata: { ...message.metadata, requestState } },
    });
  };
  setState('failed');
  assert.deepEqual(names(), ['plan.txt']);
  setState('queued');
  assert.deepEqual(names(), ['notes.txt']);
});

test('the next prompt carries the latest document sent, unless it is left out', () => {
  const store = createStore();
  const thread = getDefaultThread();
  store.set(threadAtom, thread);
  const attach = (id: string, name: string, mediaType: string) => ({
    ...job(thread, id),
    imageAttachments: [{ id: name, name, mediaType, size: 1, dataUrl: 'data:,' }],
  });
  const document = () => store.get(documentMessageAtom);
  const name = () => document()?.imageAttachments?.[0].name;

  const first = attach('q1', 'lease.pdf', 'application/pdf');
  store.set(enqueueChatJobAtom, first);
  store.set(dequeueNextChatJobAtom);
  reply(store, first);
  assert.equal(name(), 'lease.pdf');
  // One waiting goes out before the next prompt, and pictures and data files change nothing.
  store.set(enqueueChatJobAtom, attach('q2', 'notes.txt', 'text/plain'));
  store.set(enqueueChatJobAtom, attach('q3', 'sales.csv', 'text/csv'));
  assert.equal(name(), 'notes.txt');

  const id = document()!.id;
  store.set(setLeftOutAtom, { id, isLeftOut: true });
  assert.equal(document()?.isLeftOut, true);
  store.set(setLeftOutAtom, { id, isLeftOut: false });
  assert.equal(document()?.isLeftOut, undefined);

  // Sent again, its document stays out of later questions, whatever its state becomes.
  const again = { ...attach('q4', 'plan.txt', 'text/plain'), isLeftOut: true as const };
  store.set(enqueueChatJobAtom, again);
  assert.equal(document()?.isLeftOut, true);
  assert.equal(toPromptMessage(again, { requestState: 'streaming' }).isLeftOut, true);
  store.set(setLeftOutAtom, { id: again.userMessageId, isLeftOut: false });

  // Another tab's chat isn't this one's to change.
  store.set(chatsBusyElsewhereAtom, { [thread.id]: true });
  store.set(setLeftOutAtom, { id, isLeftOut: true });
  assert.equal(document()?.isLeftOut, undefined);
});

test('a prompt leaving the queue clears the error an earlier reply left', () => {
  const store = createStore();
  const thread = getDefaultThread();

  store.set(enqueueChatJobAtom, job(thread, 'f1'));
  store.set(dequeueNextChatJobAtom);
  store.set(enqueueChatJobAtom, job(thread, 'f2'));
  store.set(threadChatErrorsAtom, { [thread.id]: { message: 'Rate limited' } });
  store.set(pauseChatQueueAtom, thread.id, 'failed');
  finish(store);

  // "Send now".
  store.set(resumeChatQueueAtom, thread.id);
  store.set(dequeueNextChatJobAtom);
  assert.equal(store.get(activeChatJobsAtom)[0]?.id, 'f2');
  assert.equal(store.get(threadChatErrorsAtom)[thread.id], undefined);
});

test('cancelling the first prompt passes its role to the next one waiting', () => {
  const store = createStore();
  const busy = getDefaultThread();
  const base = getDefaultThread();
  const defaultName = base.metadata.name;
  // Another chat is replying, so this new chat's prompts both wait.
  store.set(enqueueChatJobAtom, job(busy, 'busy'));
  store.set(dequeueNextChatJobAtom);

  const named = {
    ...base,
    metadata: { ...base.metadata, name: 'First question', nameSource: 'prompt' as const },
  };
  store.set(threadAtom, named);
  store.set(enqueueChatJobAtom, {
    ...job(named, 'first'),
    prompt: 'First question',
    isFirstPrompt: true,
    rename: { from: defaultName, to: 'First question' },
  });
  store.set(enqueueChatJobAtom, { ...job(named, 'second'), prompt: 'Second question\nmore' });

  store.set(cancelQueuedChatJobAtom, 'first' as ChatJob['id']);
  const next = store.get(queuedChatJobsAtom).find(({ id }) => id === ('second' as string));
  assert.equal(next?.isFirstPrompt, true);
  assert.deepEqual(next?.rename, { from: defaultName, to: 'Second question' });
  assert.equal(store.get(threadAtom)?.metadata.name, 'Second question');
  assert.equal(store.get(threadAtom)?.metadata.nameSource, 'prompt');

  // Cancelled too, the chat goes back to its default name.
  store.set(cancelQueuedChatJobAtom, 'second' as ChatJob['id']);
  assert.equal(store.get(threadAtom)?.metadata.name, defaultName);
  assert.equal(store.get(threadAtom)?.metadata.nameSource, 'default');
});

test('prompts never sent go back in place and in order, ahead of newer ones', () => {
  const store = createStore();
  const thread = getDefaultThread();
  const busy = getDefaultThread();
  store.set(enqueueChatJobAtom, job(busy, 'busy'));
  store.set(dequeueNextChatJobAtom);
  // Sent after the closed page's prompts, while another chat replies.
  store.set(enqueueChatJobAtom, job(thread, 'new'));

  const again = (id: string) =>
    ({ ...job(thread, `${id}-again`), userMessageId: id }) as unknown as ChatJob;
  store.set(enqueueChatJobAtom, again('a'), { ahead: true });
  store.set(enqueueChatJobAtom, again('b'), { ahead: true, afterPrompt: 'a' as ChatJob['id'] });
  store.set(enqueueChatJobAtom, again('c'), { ahead: true, afterPrompt: 'b' as ChatJob['id'] });
  assert.deepEqual(
    store.get(queuedChatJobsAtom).map(({ id }) => id),
    ['a-again', 'b-again', 'c-again', 'new']
  );
});

test('a closed page leaves waiting prompts not sent and a streaming reply interrupted', () => {
  const store = createStore();
  const thread = getDefaultThread();
  store.set(enqueueChatJobAtom, job(thread, 'a'));
  store.set(dequeueNextChatJobAtom);
  store.set(enqueueChatJobAtom, job(thread, 'b'));
  const states = () =>
    store.get(threadMessagesAtom)[thread.id].map(({ id, metadata }) => [id, metadata.requestState]);
  assert.deepEqual(states(), [
    ['a', 'streaming'],
    ['b', 'queued'],
  ]);

  assert.deepEqual(
    interruptPendingRequests(store.get(threadMessagesAtom))[thread.id].map(
      ({ metadata }) => metadata.requestState
    ),
    ['interrupted', 'unsent']
  );
  store.set(resetChatQueueAtom);
  assert.deepEqual(states(), [
    ['a', 'interrupted'],
    ['b', 'unsent'],
  ]);
});

test('prompts never sent stay out of the history a later prompt goes with', () => {
  const store = createStore();
  const thread = getDefaultThread();
  const unsent = {
    id: 'u',
    role: 'user',
    type: 'text',
    content: 'never sent',
    metadata: { model: thread.settings.model, profile: null, timestamp: 1, requestState: 'unsent' },
  } as unknown as IMessage;
  store.set(threadMessagesAtom, { [thread.id]: [unsent] });
  store.set(enqueueChatJobAtom, job(thread, 'next'));
  store.set(dequeueNextChatJobAtom);
  assert.deepEqual(store.get(activeChatJobsAtom)[0]?.messages, []);
});

test('prompts waiting for a failed model follow the chat to the new one, if it can read them', () => {
  const store = createStore();
  const thread = getDefaultThread();
  const other = getDefaultThread();
  const onOther = { ...thread, settings: getSettingsForModel(thread.settings, 'picked-by-hand') };
  const image = { id: 'f', name: 'a.png', mediaType: 'image/png', dataUrl: '' };
  store.set(queuedChatJobsAtom, [
    job(thread, 'plain'),
    { ...job(thread, 'image'), imageAttachments: [image] },
    { ...job(thread, 'other-model'), thread: onOther },
    job(other, 'other-chat'),
  ] as ChatJob[]);
  store.set(moveWaitingPromptsAtom, {
    threadId: thread.id,
    from: thread.settings.model,
    option: { name: 'new', type: 'text' } as ModelOption,
    settings: getSettingsForModel(thread.settings, 'new'),
    runsPython: false,
  });
  assert.deepEqual(
    store.get(queuedChatJobsAtom).map((queued) => queued.thread.settings.model as string),
    ['new', thread.settings.model, 'picked-by-hand', other.settings.model]
  );
});

/** A chat whose reply failed with prompts waiting after it, while another chat streams. */
const failedWithWaiting = () => {
  const store = createStore();
  const thread = getDefaultThread();
  store.set(enqueueChatJobAtom, job(getDefaultThread(), 'other'));
  store.set(dequeueNextChatJobAtom);
  store.set(enqueueChatJobAtom, job(thread, 'waiting'));
  store.set(pauseChatQueueAtom, thread.id, 'failed');
  store.set(enqueueChatJobAtom, job(thread, 'retry'), { ahead: true });
  assert.deepEqual(store.get(pausedChatQueuesAtom), {});
  return { store, thread };
};

test('cancelling a retry that never went out holds the prompts after it again', () => {
  const { store, thread } = failedWithWaiting();

  store.set(cancelQueuedChatJobAtom, 'retry' as ChatJob['id']);
  assert.equal(store.get(pausedChatQueuesAtom)[thread.id], 'failed');
  finish(store);
  store.set(dequeueNextChatJobAtom);
  assert.equal(store.get(activeChatJobsAtom).length, 0);

  store.set(cancelQueuedChatJobAtom, 'waiting' as ChatJob['id']);
  assert.deepEqual(store.get(pausedChatQueuesAtom), {});
});

test('a prompt sent after the retry is a go-ahead that cancelling the retry keeps', () => {
  const { store, thread } = failedWithWaiting();

  store.set(enqueueChatJobAtom, job(thread, 'new'));
  store.set(cancelQueuedChatJobAtom, 'retry' as ChatJob['id']);
  assert.deepEqual(store.get(pausedChatQueuesAtom), {});
  finish(store);
  store.set(dequeueNextChatJobAtom);
  assert.equal(store.get(activeChatJobsAtom)[0]?.id, 'waiting');
});

const videoReply = (
  of: string,
  video: Partial<Extract<IMessage, { type: 'video_url' }>['video_url']>
) =>
  ({
    id: `${of}-reply`,
    role: 'assistant',
    type: 'video_url',
    content: '',
    video_url: { url: '', mediaType: 'video/mp4', size: 0, status: 'failed', ...video },
    metadata: { model: 'm', profile: null, timestamp: 2, requestId: of },
  }) as unknown as IMessage;
const videoPrompt = (id: string, requestState?: IMessage['metadata']['requestState']) =>
  ({
    id,
    role: 'user',
    type: 'text',
    content: id,
    metadata: { model: 'm', profile: null, timestamp: 1, requestId: id, requestState },
  }) as unknown as IMessage;

test('a reload offers no Retry on a video the provider accepted', () => {
  const retryable = (messages: IMessage[]) =>
    getRetryRun(interruptPendingRequests({ chat: messages }).chat, new Set()).retryableMessage?.id;

  assert.equal(
    retryable([
      videoPrompt('a', 'streaming'),
      videoReply('a', { status: 'generating', jobId: 'j' }),
    ]),
    undefined
  );
  // Chats saved before this rule.
  assert.equal(retryable([videoPrompt('a', 'failed'), videoReply('a', { jobId: 'j' })]), undefined);
  // No job was made, or the provider gave up on it: Retry is the only way on.
  assert.equal(
    retryable([videoPrompt('a', 'streaming'), videoReply('a', { status: 'generating' })]),
    'a'
  );
  assert.equal(
    retryable([videoPrompt('a', 'failed'), videoReply('a', { jobId: 'j', terminal: true })]),
    'a'
  );
});

test('a video stopped before it was asked for leaves no card, and its prompt keeps its key', () => {
  const store = createStore();
  const thread = getDefaultThread();
  thread.settings = { ...thread.settings, modelType: 'video' };
  const start = (id: string) => {
    const video = { ...job(thread, id), videoKey: `key-${id}` };
    store.set(enqueueChatJobAtom, video);
    store.set(dequeueNextChatJobAtom);
    const controller = new AbortController();
    registerActiveStream(thread.id, controller);
    return { video, signal: controller.signal };
  };
  const has = ({ assistantMessageId }: ChatJob) =>
    store.get(threadMessagesAtom)[thread.id].some(({ id }) => id === assistantMessageId);
  const remove = (message: { threadId: ChatJob['threadId']; id: string }) =>
    store.set(removeThreadMessageAtom, message);

  const stopped = start('v1');
  assert.ok(has(stopped.video));
  abortThreadStream(thread.id);
  assert.deepEqual(endUnsentRequest(stopped.video, stopped.signal, remove), {
    status: 'cancelled',
    videoKey: 'key-v1',
  });
  assert.equal(has(stopped.video), false);
  finish(store);

  // Taken over by another tab, the chat is that tab's to change.
  const discarded = start('v2');
  discardThreadStream(thread.id);
  endUnsentRequest(discarded.video, discarded.signal, remove);
  assert.ok(has(discarded.video));
});

test("a video's card settles its own prompt, and fails it once the provider gives up", () => {
  const store = createStore();
  store.set(threadMessagesAtom, {
    chat: [
      videoPrompt('a', 'interrupted'),
      videoReply('a', { jobId: 'j' }),
      videoPrompt('b', 'unsent'),
    ],
  });
  const states = () =>
    store.get(threadMessagesAtom).chat.map(({ metadata }) => metadata.requestState);
  const video = { url: '', mediaType: 'video/mp4', size: 0, jobId: 'j' };

  store.set(updateVideoReplyAtom, {
    threadId: 'chat',
    id: 'a-reply',
    video: { ...video, status: 'ready' },
    totalMs: 90_000,
  });
  assert.deepEqual(states(), [undefined, undefined, 'unsent']);
  const timing = () => store.get(threadMessagesAtom).chat[1].metadata.timing;
  assert.deepEqual(timing(), { totalMs: 90_000 });

  store.set(updateVideoReplyAtom, {
    threadId: 'chat',
    id: 'a-reply',
    video: { ...video, status: 'failed', terminal: true },
  });
  assert.deepEqual(states(), ['failed', undefined, 'unsent']);
  assert.deepEqual(timing(), { totalMs: 90_000 });
});

const activeIds = (store: ReturnType<typeof createStore>) =>
  store.get(activeChatJobsAtom).map(({ id }) => id as string);
const stateOf = (store: ReturnType<typeof createStore>, { id }: { id: string }, message: string) =>
  store.get(threadMessagesAtom)[id].find((item) => item.id === message)?.metadata.requestState;

test('chats reply side by side, while follow-ups wait for the reply in their own chat', () => {
  const store = createStore();
  const [a, b] = [getDefaultThread(), getDefaultThread()];

  store.set(enqueueChatJobAtom, job(a, 'a1'));
  store.set(dequeueNextChatJobAtom);
  store.set(enqueueChatJobAtom, job(a, 'a2'));
  store.set(enqueueChatJobAtom, job(b, 'b1'));
  assert.equal(stateOf(store, a, 'a2'), 'queued');
  assert.equal(stateOf(store, b, 'b1'), 'streaming');

  store.set(dequeueNextChatJobAtom);
  store.set(dequeueNextChatJobAtom);
  assert.deepEqual(activeIds(store), ['a1', 'b1']);

  // Another chat's reply ending doesn't let the follow-up out.
  finish(store, b);
  store.set(dequeueNextChatJobAtom);
  assert.deepEqual(activeIds(store), ['a1']);
  finish(store, a);
  store.set(dequeueNextChatJobAtom);
  assert.deepEqual(activeIds(store), ['a2']);
});

test('past the limit chats take turns, in the order they asked', () => {
  const store = createStore();
  const threads = Array.from({ length: MAX_ACTIVE_CHATS + 2 }, () => getDefaultThread());
  const start = () => threads.forEach(() => store.set(dequeueNextChatJobAtom));

  threads.slice(0, MAX_ACTIVE_CHATS).forEach((thread, index) => {
    store.set(enqueueChatJobAtom, job(thread, `t${index}`));
  });
  start();
  // Asked before them, but its chat is already replying.
  store.set(enqueueChatJobAtom, job(threads[0], 'follow-up'));
  store.set(enqueueChatJobAtom, job(threads[0], 'follow-up 2'));
  const [next, last] = threads.slice(MAX_ACTIVE_CHATS);
  store.set(enqueueChatJobAtom, job(next, 'next'));
  store.set(enqueueChatJobAtom, job(last, 'last'));
  start();
  assert.equal(activeIds(store).length, MAX_ACTIVE_CHATS);
  assert.equal(stateOf(store, next, 'next'), 'queued');
  const states = store.get(threadChatStateAtom);
  assert.equal(states[threads[0].id].state, 'streaming');
  assert.deepEqual(states[next.id], { state: 'queued', position: 1 });
  assert.deepEqual(states[last.id], { state: 'queued', position: 2 });

  // A chat that has replied lets the others go before its own follow-ups, which keep their order.
  finish(store, threads[0]);
  start();
  assert.deepEqual(activeIds(store).at(-1), 'next');
  assert.equal(activeIds(store).length, MAX_ACTIVE_CHATS);
  assert.deepEqual(
    store.get(queuedChatJobsAtom).map(({ id }) => id as string),
    ['last', 'follow-up', 'follow-up 2']
  );
  assert.equal(store.get(threadChatStateAtom)[threads[0].id].position, 2);
});

test('a video holds no place and waits for none, but keeps its turn in its own chat', () => {
  const store = createStore();
  const videoJob = (thread: ReturnType<typeof getDefaultThread>, id: string) =>
    job({ ...thread, settings: { ...thread.settings, modelType: 'video' } }, id);
  const [film, clip, mixed] = Array.from({ length: 3 }, () => getDefaultThread());
  const texts = Array.from({ length: MAX_ACTIVE_CHATS }, () => getDefaultThread());
  const start = () => Array.from({ length: 8 }).forEach(() => store.set(dequeueNextChatJobAtom));

  store.set(enqueueChatJobAtom, videoJob(film, 'film'));
  start();
  texts.forEach((thread, index) => store.set(enqueueChatJobAtom, job(thread, `t${index}`)));
  start();
  assert.equal(activeIds(store).length, MAX_ACTIVE_CHATS + 1);

  // All places are taken: a text prompt waits, and so does the video written after it.
  store.set(enqueueChatJobAtom, job(mixed, 'text'));
  store.set(enqueueChatJobAtom, videoJob(mixed, 'after text'));
  store.set(enqueueChatJobAtom, videoJob(clip, 'clip'));
  assert.equal(stateOf(store, mixed, 'text'), 'queued');
  assert.equal(stateOf(store, clip, 'clip'), 'streaming');
  start();
  assert.deepEqual(
    store.get(queuedChatJobsAtom).map(({ id }) => id as string),
    ['text', 'after text']
  );

  // A video ending frees no place.
  finish(store, film);
  start();
  assert.equal(activeIds(store).includes('text'), false);
  finish(store, texts[0]);
  start();
  assert.equal(activeIds(store).at(-1), 'text');
});

test('a prompt is sent once, however often other chats start and end', () => {
  const [a, b] = [job(getDefaultThread(), 'a'), job(getDefaultThread(), 'b')];
  const startNew = createJobStarter();
  const sent: string[] = [];
  const send = ({ id }: ChatJob) => sent.push(id);

  startNew([a], send);
  startNew([a, b], send);
  startNew([b], send);
  startNew([b], send);
  assert.deepEqual(sent, ['a', 'b']);
});

test("stopping, giving up or ending one chat's reply leaves the others alone", () => {
  const store = createStore();
  const [a, b] = [getDefaultThread(), getDefaultThread()];
  const [first, second, newer] = [1, 2, 3].map(() => new AbortController());
  registerActiveStream(a.id, first);
  registerActiveStream(b.id, second);

  abortThreadStream(a.id);
  assert.equal(first.signal.aborted, true);
  assert.equal(second.signal.aborted, false);

  // The old reply ends after a newer one began in its chat: Stop must still reach the newer one.
  registerActiveStream(a.id, newer);
  clearActiveStream(a.id, first);
  abortThreadStream(a.id);
  assert.equal(newer.signal.aborted, true);

  store.set(enqueueChatJobAtom, job(a, 'a1'));
  store.set(enqueueChatJobAtom, job(b, 'b1'));
  store.set(dequeueNextChatJobAtom);
  store.set(dequeueNextChatJobAtom);
  assert.equal(store.set(giveUpChatAtom, a.id), true);
  assert.equal(stateOf(store, a, 'a1'), 'unsent');
  assert.equal(stateOf(store, b, 'b1'), 'streaming');
  assert.equal(second.signal.aborted, false);

  abortAllStreams();
  assert.equal(second.signal.aborted, true);
  assert.equal(isDiscardedStream(second.signal), true);
});
