// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner. The
// HTML renderer is left out: it loads only when asked, and needs Vite.
//   esbuild apps/client/app/utils/thread-export.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' '--define:import.meta.env={}' \
//     "--banner:js=import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" \
//     '--external:@/components/*' --outfile=/tmp/thread-export.test.mjs
//   node --test /tmp/thread-export.test.mjs
import { updateMessages } from './storage.test-helper';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImageAttachment } from 'utils';
import { getDefaultThread, type IMessage } from '@/store';
import { createFork } from './thread-forks';
import { deleteAllChats, hashFile, saveChatFile, setActiveWorkspaceAccount } from '@/utils/storage';
import { storeFiles } from './stored-files';
import { stubFileReader } from './stored-files.test-stub';
import {
  ExportLoadError,
  exportThreadJson,
  formatThreadForSharing,
  getExportedThinking,
  getJsonExportNote,
  getJsonExportProblem,
  hasMediaToSave,
  isExported,
  loadThreadPage,
  makeThreadJson,
} from './thread-export';
import { MAX_IMPORT_FORKS, parseThreadExport } from './thread-import';

test('a renderer that is gone after a deploy fails as a load, not as a page', async () => {
  const cause = new TypeError('Failed to fetch dynamically imported module');
  const error = await loadThreadPage(() => Promise.reject(cause)).catch(
    (reason: unknown) => reason
  );
  assert.ok(error instanceof ExportLoadError);
  assert.equal(error.cause, cause);
});

test('a JSON export says in one note what it lacks', () => {
  const whole = { missingFiles: 0, videos: 0 };
  assert.equal(getJsonExportNote(whole, { isBackedUp: true }), undefined);
  assert.deepEqual(getJsonExportNote({ ...whole, videos: 1 }, { isBackedUp: true }), {
    title: "1 video isn't in the export",
    description:
      'The file only has its link, which can expire. Settings > Backup includes videos saved in this browser.',
    isWarning: false,
  });
  // The lost files come first, and nothing else hides them.
  assert.deepEqual(getJsonExportNote({ missingFiles: 2, videos: 3 }, { isBackedUp: false }), {
    title: "2 files are no longer in this browser, so they aren't in the export",
    description: "3 videos aren't in the export. The file only has their links, which can expire.",
    isWarning: true,
  });
  // A backup leaves out incognito and example chats.
  const all = { missingFiles: 1, videos: 1, importProblem: 'size' as const };
  assert.match(
    getJsonExportNote(all, { isBackedUp: true })?.description ?? '',
    /use Settings > Backup/
  );
  assert.doesNotMatch(getJsonExportNote(all, { isBackedUp: false })?.description ?? '', /Backup/);
  const large = (hasForks: boolean) =>
    getJsonExportNote({ ...whole, importProblem: 'size' }, { isBackedUp: true, hasForks });
  assert.match(large(true)?.description ?? '', /Leave out the forks/);
  assert.doesNotMatch(large(false)?.description ?? '', /forks/);
});

test('a file too large to make names the way out, and trying again is not one', () => {
  const problem = (hasForks: boolean) =>
    getJsonExportProblem(new RangeError('Invalid string length'), { isBackedUp: true, hasForks });
  assert.match(problem(true).text ?? '', /Leave out the forks/);
  assert.doesNotMatch(problem(false).text ?? '', /forks/);
  assert.equal(problem(true).canRetry, false);
  assert.equal(getJsonExportProblem(new Error('x'), { isBackedUp: true }).canRetry, true);
});

test('found pictures are listed as links to their pages, never as the pictures', () => {
  const reply = {
    id: 'r1',
    role: 'assistant',
    type: 'text',
    content: '',
    foundImages: [
      {
        url: 'https://img.example/a.jpg',
        pageUrl: 'https://a.example/cat_(animal)',
        title: 'A [big] cat',
        query: 'cat',
      },
      { url: 'https://img.example/b.jpg', pageUrl: 'https://b.example/', query: 'cat' },
    ],
    metadata: { model: 'some-model', timestamp: '2026-12-22T10:00:00Z' },
  } as unknown as IMessage;
  const text = formatThreadForSharing('Cats', [reply]);
  assert.equal(
    text,
    '# Cats\n\n**some-model**\n\n- [Image: A \\[big\\] cat](https://a.example/cat_%28animal%29)\n- [Image](https://b.example/)'
  );
});

test('Python is written as code, its output, and its charts as tables', () => {
  const reply = {
    id: 'r1',
    role: 'assistant',
    type: 'text',
    content: 'Done.',
    pythonRuns: [
      {
        id: '1',
        code: 'print("```")',
        status: 'done',
        output: '```\n',
        note: 'The PDF has no arrows.',
        charts: [
          {
            kind: 'bar',
            title: 'Sales',
            x: 'a|b',
            series: ['n'],
            unit: 'k',
            targets: [{ label: 'Goal', value: 9 }],
            rows: [
              ['x', 1],
              ['y', null],
            ],
          },
        ],
      },
    ],
    metadata: { model: 'some-model', timestamp: 1 },
  } as unknown as IMessage;
  const text = formatThreadForSharing('Sales', [reply]);
  assert.ok(text.includes('````python\nprint("```")\n````'));
  assert.ok(
    text.includes(
      'Chart: Sales\n\n| a\\|b | n (k) |\n| --- | --- |\n| x | 1 |\n| y |  |\n\nGoal: 9 k'
    )
  );
  assert.ok(text.includes('The PDF has no arrows.'));
  assert.ok(text.endsWith('Done.'));
});

const attach = (id: string, content = id): ImageAttachment => ({
  id,
  name: `${id}.csv`,
  mediaType: 'text/csv',
  size: content.length,
  dataUrl: `data:text/csv;base64,${btoa(content)}`,
});
const gone: ImageAttachment = { ...attach('gone'), dataUrl: '', fileId: 'f'.repeat(64) };

test('a JSON export holds its files, counts what is missing, and imports elsewhere', async () => {
  stubFileReader();
  setActiveWorkspaceAccount('exports');
  const file = attach('a', 'content');
  let pointer = file;
  await updateMessages(async (stored) => {
    const { stored: kept } = await storeFiles({
      chat: [
        { id: 'm', role: 'user', type: 'text', imageAttachments: [file] } as unknown as IMessage,
      ],
    });
    pointer = kept.chat[0].imageAttachments![0];
    return stored;
  });
  assert.equal(pointer.dataUrl, '');
  let exported: Blob | undefined;
  Object.assign(globalThis, {
    document: {
      createElement: () => ({ click: () => {}, remove: () => {} }),
      body: { appendChild: () => {} },
    },
    window: { setTimeout: () => 0 },
  });
  const { createObjectURL } = URL;
  URL.createObjectURL = (blob) => {
    exported = blob as Blob;
    return 'blob:export';
  };
  const { pinned: _pinned, ...metadata } = getDefaultThread().metadata;
  const { settings } = getDefaultThread();
  const modelConfig = { ...settings.modelConfig, webSearch: true, searchAllowedIn: 'my-project' };
  const thread = {
    ...getDefaultThread(),
    settings: { ...settings, modelConfig },
    metadata: { ...metadata, projectId: 'my-project' },
  };
  const metadataOf = { timestamp: 1, model: 'claude-x', profile: null };
  const own = [
    {
      id: 'm',
      role: 'user',
      type: 'text',
      content: 'm',
      metadata: metadataOf,
      imageAttachments: [pointer, gone],
    },
    {
      id: 'r',
      role: 'assistant',
      type: 'text',
      content: 'Hi',
      reasoning: 'They said two weeks',
      metadata: { ...metadataOf, profile: 'normal', hadProjectInstructions: true },
    },
  ] as unknown as IMessage[];
  try {
    const large = [{ ...own[0], imageAttachments: [], content: 'x'.repeat(150 * 1024 * 1024) }];
    assert.deepEqual(await exportThreadJson('Chat', thread, large), {
      missingFiles: 0,
      videos: 0,
      importProblem: 'size',
    });
    const video = (video_url: object) =>
      ({
        ...own[1],
        id: crypto.randomUUID(),
        type: 'video_url',
        video_url,
      }) as unknown as IMessage;
    const url = 'https://provider.example/clip';
    const clips = [
      video({ url, status: 'ready' }),
      video({ url }),
      video({ url: '', status: 'generating' }),
      video({ url: '', status: 'failed' }),
      video({ url, status: 'expired' }),
      video({ url: '/demo/clip.mp4', status: 'ready' }),
    ];
    assert.equal((await exportThreadJson('Chat', thread, clips)).videos, 2);
    assert.deepEqual(await exportThreadJson('Chat', thread, own), {
      missingFiles: 1,
      videos: 0,
    });
  } finally {
    URL.createObjectURL = createObjectURL;
    delete (globalThis as { document?: unknown }).document;
    delete (globalThis as { window?: unknown }).window;
  }
  // The whole chat, thinking included, as with a person's own assistant. Its project isn't in it.
  assert.doesNotMatch(await exported!.text(), /projectId|searchAllowedIn|my-project/);
  assert.equal(thread.settings.modelConfig.searchAllowedIn, 'my-project');
  // As in another browser.
  await deleteAllChats();
  const result = parseThreadExport(await exported!.text());
  assert.ok(result.ok);
  const [asked, answer] = result.chat.messages;
  assert.deepEqual(asked.imageAttachments, [file, gone]);
  // Imported, its thinking still stays out of a page.
  assert.equal(answer.reasoning, 'They said two weeks');
  assert.equal(getExportedThinking(answer), undefined);
});

const reply = (metadata: object, more: object = {}) =>
  ({
    id: 'r',
    role: 'assistant',
    type: 'text',
    content: 'Hi',
    reasoning: 'Think',
    metadata: { model: 'm', timestamp: 1, profile: 'normal', ...metadata },
    ...more,
  }) as unknown as IMessage;

test('thinking leaves with a page only when a built-in assistant wrote it', () => {
  assert.equal(getExportedThinking(reply({})), 'Think');
  assert.equal(getExportedThinking(reply({ profile: 'developer' })), 'Think');
  // Its own assistants, in new chats and in those from before their names were kept.
  assert.equal(getExportedThinking(reply({ profile: 'custom', assistantName: 'Mine' })), undefined);
  assert.equal(getExportedThinking(reply({ profile: 'custom' })), undefined);
  assert.equal(getExportedThinking(reply({ assistantName: 'Mine' })), undefined);
  assert.equal(getExportedThinking(reply({ hadProjectInstructions: true })), undefined);
  assert.equal(getExportedThinking(reply({ hadProjectFiles: true })), undefined);
  assert.equal(getExportedThinking(reply({ hadProjectSearch: true })), undefined);
  assert.equal(getExportedThinking(reply({ hadMemories: true })), undefined);
  // It can't be told who wrote it.
  assert.equal(getExportedThinking(reply({ profile: null })), undefined);
  assert.equal(getExportedThinking(reply({ profile: undefined })), undefined);
  assert.equal(getExportedThinking(reply({}, { reasoning: ' ' })), undefined);
  assert.equal(getExportedThinking(reply({}, { role: 'user' })), undefined);
});

test('Markdown names pictures and files, or has the links it is given', () => {
  const [linked, named] = [attach('a'), attach('b')];
  const image_url = { url: 'data:image/png;base64,AA==', alt: 'A cat', size: '1x1' };
  const messages = [
    { ...reply({}), role: 'user', content: 'See these', fileAttachments: [linked, named] },
    reply({}, { type: 'image_url', image_url }),
  ] as IMessage[];
  assert.equal(
    formatThreadForSharing('Chat', messages),
    '# Chat\n\n**You**\n\nSee these\n\n[Attachment: a.csv]\n\n[Attachment: b.csv]\n\n**m**\n\n[Image: A cat]'
  );
  const links = new Map<object, string>([
    [linked, '[a.csv](files/a.csv)'],
    [image_url, '![A cat](files/picture-1.png)'],
  ]);
  assert.equal(
    formatThreadForSharing('Chat', messages, links),
    '# Chat\n\n**You**\n\nSee these\n\n[a.csv](files/a.csv)\n\n[Attachment: b.csv]\n\n**m**\n\n![A cat](files/picture-1.png)'
  );
});

test('only a chat with pictures or files in the exchange has some to save', () => {
  const withFile = { fileAttachments: [attach('a')] };
  assert.equal(hasMediaToSave([reply({})]), false);
  assert.equal(hasMediaToSave([reply({}, { type: 'video_url' })]), false);
  assert.equal(hasMediaToSave([reply({ requestState: 'failed' }, withFile)]), false);
  assert.equal(hasMediaToSave([reply({}), reply({}, withFile)]), true);
  assert.equal(hasMediaToSave([reply({}, { imageAttachments: [attach('a')] })]), true);
  assert.equal(hasMediaToSave([reply({}, { type: 'image_url' })]), true);
});

test('only what was part of the exchange is in a page', () => {
  const states = [undefined, 'streaming', 'interrupted', 'failed', 'unsent', 'queued'];
  assert.deepEqual(
    states.filter((requestState) => isExported(reply({ requestState }))),
    [undefined, 'streaming', 'interrupted']
  );
});

test('an export counts a missing picture, also a generated one, as it does other files', async () => {
  stubFileReader();
  setActiveWorkspaceAccount('exported-pictures');
  const photo = { ...attach('photo'), mediaType: 'image/png' } as ImageAttachment;
  const blob = new Blob(['photo'], { type: 'image/png' });
  const fileId = await hashFile(blob);
  await saveChatFile(fileId, blob);
  const messages = [
    { ...reply({}), role: 'user', imageAttachments: [{ ...photo, dataUrl: '', fileId }] },
    reply({}, { type: 'image_url', image_url: { url: '', fileId, alt: '', size: '1x1' } }),
    reply(
      {},
      { type: 'image_url', image_url: { url: '', fileId: gone.fileId, alt: '', size: '1x1' } }
    ),
  ] as IMessage[];
  let exported: Blob | undefined;
  Object.assign(globalThis, {
    document: {
      createElement: () => ({ click: () => {}, remove: () => {} }),
      body: { appendChild: () => {} },
    },
    window: { setTimeout: () => 0 },
  });
  const { createObjectURL } = URL;
  URL.createObjectURL = (file) => {
    exported = file as Blob;
    return 'blob:export';
  };
  try {
    const { missingFiles } = await exportThreadJson('Chat', getDefaultThread(), messages);
    assert.equal(missingFiles, 1);
  } finally {
    URL.createObjectURL = createObjectURL;
    delete (globalThis as { document?: unknown }).document;
    delete (globalThis as { window?: unknown }).window;
  }
  const json = JSON.parse(await exported!.text());
  const dataUrl = `data:image/png;base64,${btoa('photo')}`;
  assert.equal(json.messages[0].imageAttachments[0].dataUrl, dataUrl);
  assert.deepEqual(json.messages[1].image_url, { url: dataUrl, alt: '', size: '1x1' });
  assert.equal(json.messages[2].image_url.fileId, gone.fileId);
});

test('a JSON export names what a reply found in its project, without where it is or what it says', async () => {
  Object.assign(globalThis, {
    document: {
      createElement: () => ({ click: () => {}, remove: () => {} }),
      body: { appendChild: () => {} },
    },
    window: { setTimeout: () => 0 },
  });
  let exported: Blob | undefined;
  const { createObjectURL } = URL;
  URL.createObjectURL = (blob) => {
    exported = blob as Blob;
    return 'blob:export';
  };
  const found = reply(
    { timestamp: 1, model: 'm', profile: null },
    {
      projectSearch: {
        queries: ['refund'],
        sources: [
          {
            mark: 'S1',
            title: 'Policy',
            fileKey: 'f'.repeat(64),
            page: 3,
            quote: { before: 'secret', match: 'words', after: '' },
          },
          { mark: 'S2', title: 'Old chat', chatId: 'chat-id', messageId: 'message-id', date: 5 },
        ],
        citations: [{ mark: 'S1', at: 1 }],
      },
    }
  );
  await exportThreadJson('Chat', getDefaultThread(), [found]);
  URL.createObjectURL = createObjectURL;
  const text = await exported!.text();
  assert.deepEqual(JSON.parse(text).messages[0].projectSearch, {
    queries: ['refund'],
    sources: [
      { mark: 'S1', title: 'Policy', page: 3 },
      { mark: 'S2', title: 'Old chat' },
    ],
    citations: [{ mark: 'S1', at: 1 }],
  });
  assert.doesNotMatch(text, /chat-id|message-id|secret|f{64}/);
});

test('a chat exported with its forks comes back as one family, under new ids', async () => {
  const say = (id: string, role: IMessage['role'], extra: object = {}) =>
    ({
      id,
      role,
      type: 'text',
      content: id,
      metadata: { timestamp: 1, model: 'claude-x', profile: null },
      ...extra,
    }) as unknown as IMessage;
  const root = getDefaultThread();
  root.metadata.name = 'Trip';
  const lost = {
    id: 'file',
    name: 'a.png',
    mediaType: 'image/png',
    size: 1,
    dataUrl: '',
    fileId: 'e'.repeat(64),
  };
  const messages = [
    say('q1', 'user', { imageAttachments: [lost] }),
    say('a1', 'assistant'),
    say('q2', 'user'),
  ];
  const fork = createFork(root, messages, 'a1', { name: 'Fork 1 of Trip' })!;
  const forkMessages = [...fork.messages, say('q3', 'user'), say('a3', 'assistant')];
  const nested = createFork(fork.thread, forkMessages, 'a3', { name: 'Hotels' })!;

  const { file, missingFiles, importProblem } = await makeThreadJson({ thread: root, messages }, [
    nested,
    { thread: fork.thread, messages: forkMessages },
  ]);
  assert.equal(importProblem, undefined);
  // The copies of one lost file are one.
  assert.equal(missingFiles, 1);

  const text = await file.text();
  // What a fork copied is only named, wherever the file has it in full.
  const listed = JSON.parse(text).forks.map(({ messages: all }: { messages: unknown[] }) =>
    all.map((item) => (typeof item === 'string' ? item : 'whole'))
  );
  assert.deepEqual(listed, [
    ['q1', 'a1', 'whole', 'whole'],
    ['q1', 'a1', 'q3', 'a3'],
  ]);
  const result = parseThreadExport(text);
  assert.ok(result.ok);
  const { chat, forks } = result;
  assert.deepEqual(
    [chat, ...forks].map(({ name }) => name),
    ['Trip', 'Hotels', 'Fork 1 of Trip']
  );
  const [hotels, first] = forks;
  assert.deepEqual(first.fork, {
    rootId: chat.id,
    parentId: chat.id,
    sourceId: chat.id,
    messageId: chat.messages[1].id,
    depth: 1,
  });
  assert.deepEqual(hotels.fork, {
    rootId: chat.id,
    parentId: first.id,
    sourceId: first.id,
    messageId: first.messages[3].id,
    depth: 2,
  });
  // What was copied still shares its ids, which is how a reply finds its forks.
  assert.equal(first.messages[0].id, chat.messages[0].id);
  assert.equal(first.messages[1].id, chat.messages[1].id);
  assert.deepEqual(
    hotels.messages.map(({ id }) => id),
    first.messages.map(({ id }) => id)
  );
  const oldIds = [root.id, fork.thread.id, nested.thread.id, 'q1', 'a1', 'q2', 'q3', 'a3'];
  const newIds = [chat, ...forks].flatMap((item) => [item.id, ...item.messages.map((m) => m.id)]);
  assert.ok(newIds.every((id) => !oldIds.includes(id)));

  // The same file twice is two families.
  const again = parseThreadExport(text);
  assert.ok(again.ok);
  assert.notEqual(again.chat.id, chat.id);
  assert.notEqual(again.chat.messages[0].id, chat.messages[0].id);

  // One chat alone keeps the format it had.
  const alone = JSON.parse(await (await makeThreadJson({ thread: root, messages })).file.text());
  assert.deepEqual(Object.keys(alone), ['thread', 'messages']);
});

test('a shared file is in the export once, and pictures edited in a fork still name it', async () => {
  const metadata = { timestamp: 1, model: 'claude-x', profile: null };
  const dataUrl = `data:image/png;base64,${'A'.repeat(300_000)}`;
  const picture = { id: 'p', name: 'a.png', mediaType: 'image/png', size: 1, dataUrl };
  const root = getDefaultThread();
  const messages = [
    { id: 'q', role: 'user', type: 'text', content: 'q', metadata, imageAttachments: [picture] },
    {
      id: 'made',
      role: 'assistant',
      type: 'image_url',
      content: '',
      metadata,
      image_url: { url: dataUrl, alt: '', size: '1x1' },
    },
    { id: 'a', role: 'assistant', type: 'text', content: 'a', metadata },
  ] as unknown as IMessage[];
  const edit = {
    id: 'e',
    role: 'user',
    type: 'text',
    content: 'Bluer',
    metadata,
    imageAttachments: [{ ...picture, id: 'p2', editOf: 'made', madeFrom: ['made'] }],
  } as unknown as IMessage;
  const forks = Array.from({ length: 3 }, () => {
    const { thread, messages: copied } = createFork(root, messages, 'a')!;
    return { thread, messages: copied };
  });
  forks[0].messages = [...forks[0].messages, edit];
  const alone = await makeThreadJson({ thread: root, messages });
  const whole = await makeThreadJson({ thread: root, messages }, forks);
  // The edit has the one picture more.
  assert.ok(whole.file.size < alone.file.size + dataUrl.length + 20_000);

  const result = parseThreadExport(await whole.file.text());
  assert.ok(result.ok);
  const [asked, made] = result.chat.messages;
  result.forks.forEach((fork) => {
    assert.equal(fork.messages[0].imageAttachments?.[0].dataUrl, dataUrl);
    assert.equal(fork.messages[0].id, asked.id);
  });
  const [edited] = result.forks[0].messages.at(-1)!.imageAttachments!;
  assert.equal(edited.editOf, made.id);
  assert.deepEqual(edited.madeFrom, [made.id]);
});

test('a copy that was changed since is kept as it is, and its video counts once', async () => {
  const metadata = { timestamp: 1, model: 'claude-x', profile: null };
  const video_url = { url: 'https://provider.example/clip', status: 'ready' };
  const messages = [
    { id: 'v', role: 'assistant', type: 'video_url', content: '', metadata, video_url },
    { id: 'a', role: 'assistant', type: 'text', content: 'before', metadata },
  ] as unknown as IMessage[];
  const root = getDefaultThread();
  const fork = createFork(root, messages, 'a')!;
  const later = createFork(root, messages, 'a')!;
  const changed = [
    { ...fork.messages[0], content: 'changed' },
    { ...fork.messages[1], content: 'after' },
  ] as IMessage[];
  const { file, videos } = await makeThreadJson({ thread: root, messages }, [
    { thread: fork.thread, messages: changed },
    { thread: later.thread, messages: later.messages },
  ]);
  assert.equal(videos, 1);
  const result = parseThreadExport(await file.text());
  assert.ok(result.ok);
  assert.equal(result.chat.messages[1].content, 'before');
  assert.equal(result.forks[0].messages[1].content, 'after');
  // An id stands for the first one written under it, here and in files made before.
  assert.deepEqual(JSON.parse(await file.text()).forks[1].messages, ['v', 'a']);
  assert.equal(result.forks[1].messages[1].content, 'before');
  assert.equal(result.forks[0].messages[1].id, result.chat.messages[1].id);
});

test('an export that cannot come back says why, and one that was stopped makes no file', async () => {
  const thread = getDefaultThread();
  const { importProblem } = await makeThreadJson({ thread, messages: [] });
  assert.equal(importProblem, 'empty');
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(makeThreadJson({ thread, messages: [] }, [], controller.signal), {
    name: 'AbortError',
  });
});

test('forks that copy more than an import takes, or are too many, are told apart from a large file', async () => {
  const metadata = { timestamp: 1, model: 'claude-x', profile: null };
  const content = 'x'.repeat(1024 * 1024);
  const messages = [
    { id: 'a', role: 'assistant', type: 'text', content, metadata },
  ] as unknown as IMessage[];
  const thread = getDefaultThread();
  const make = (count: number) =>
    makeThreadJson({ thread, messages }, Array(count).fill({ thread, messages }));
  assert.equal((await make(3)).importProblem, undefined);
  const { importProblem, ...rest } = await make(160);
  assert.equal(importProblem, 'copies');
  const note = getJsonExportNote({ ...rest, importProblem }, { isBackedUp: false, hasForks: true });
  assert.match(note?.title ?? '', /repeat too much text/);
  assert.equal(note?.description, 'Leave out the forks.');
  const none: IMessage[] = [];
  const many = Array(MAX_IMPORT_FORKS + 1).fill({ thread, messages: none });
  assert.equal((await makeThreadJson({ thread, messages }, many)).importProblem, 'forks');
});
