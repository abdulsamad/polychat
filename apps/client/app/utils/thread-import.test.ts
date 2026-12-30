// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/thread-import.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/thread-import.test.mjs
//   node --test /tmp/thread-import.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultModel, imageDimensions } from 'utils';
import { createDemoWorkspace } from './demo-threads';
import { isBackupFile, isJsonFile, MAX_IMPORT_FORKS, parseThreadExport } from './thread-import';

const prompt = {
  id: 'p1',
  role: 'user',
  type: 'text',
  content: 'Hi',
  metadata: { profile: null, timestamp: 1, model: 'claude-x' },
};
const reply = {
  id: 'r1',
  role: 'assistant',
  type: 'text',
  content: 'Hello [1]',
  sources: [
    { url: 'https://example.com', title: 'Example' },
    { url: 'javascript:alert(1)', title: 'Bad' },
  ],
  citations: [
    { url: 'https://example.com', start: 0, end: 5 },
    { url: 'javascript:alert(1)', start: 6, end: 9 },
  ],
  unreadLinks: ['https://example.org', 'javascript:alert(2)'],
  arePicturesLeftOut: true,
  wereRefused: true,
  webActivity: { activity: 'search' },
  metadata: { profile: null, timestamp: 2, model: 'claude-x', requestState: 'streaming' },
};
const exported = (overrides: Record<string, unknown> = {}, messages: unknown[] = [prompt, reply]) =>
  JSON.stringify({
    thread: {
      id: 'old',
      settings: {
        model: 'claude-x',
        modelProvider: 'anthropic',
        profile: 'normal',
        conversationContextMode: 'multi-turn',
        contextMessageLimit: 50,
        isTextToSpeechEnabled: false,
        showDetailedUsage: true,
        modelConfig: { temperature: 0.7 },
        ...overrides,
      },
      metadata: {
        name: 'Trip plan',
        version: 3,
        pinned: true,
        incognito: true,
        fork: { rootId: 'a', parentId: 'a', sourceId: 'a', messageId: 'r0', depth: 1 },
      },
    },
    messages,
  });

let counter = 0;
const newId = () => `id-${(counter += 1)}`;

test('reads an export into a standalone chat with new message ids', () => {
  const result = parseThreadExport(exported(), newId);
  assert.ok(result.ok);
  const { chat } = result;
  assert.equal(chat.name, 'Trip plan');
  assert.equal(chat.version, 3);
  assert.deepEqual(chat.settings, {
    profile: 'normal',
    conversationContextMode: 'multi-turn',
    contextMessageLimit: 50,
    isTextToSpeechEnabled: false,
    showDetailedUsage: true,
    model: 'claude-x',
    modelProvider: 'anthropic',
    modelConfig: { temperature: 0.7 },
  });
  assert.equal(chat.messages.length, 2);
  assert.notEqual(chat.messages[0].id, 'p1');
  assert.notEqual(chat.messages[0].id, chat.messages[1].id);
});

test('a chat exported alone has no forks, and forks that are not chats refuse the file', () => {
  const read = (forks: unknown) =>
    parseThreadExport(JSON.stringify({ ...JSON.parse(exported()), forks }), newId);
  const alone = parseThreadExport(exported(), newId);
  assert.ok(alone.ok);
  assert.deepEqual(alone.forks, []);
  assert.equal(read([{ thread: 'x' }]).ok, false);

  const fork = JSON.parse(exported());
  const both = read([fork, { ...fork, messages: [] }]);
  assert.ok(both.ok);
  assert.equal(both.forks.length, 1);
  // Its messages are checked like the chat's own.
  assert.deepEqual(both.forks[0].messages[1].sources, [
    { url: 'https://example.com', title: 'Example' },
  ]);
});

test('a file that names a message it lacks, or has too many forks, is refused with a reason', () => {
  const file = JSON.parse(exported());
  const read = (forks: unknown[]) => parseThreadExport(JSON.stringify({ ...file, forks }), newId);
  const both = read([{ ...file, messages: ['p1', reply] }]);
  assert.ok(both.ok);
  assert.equal(both.forks[0].messages[0].content, prompt.content);
  assert.equal(both.forks[0].messages[0].id, both.chat.messages[0].id);
  assert.deepEqual(read([{ ...file, messages: ['p1', 'gone'] }]), {
    ok: false,
    reason: 'is missing some of its messages',
  });
  assert.deepEqual(read(Array(MAX_IMPORT_FORKS + 1).fill(file)), {
    ok: false,
    reason: `has more than ${MAX_IMPORT_FORKS} forks`,
  });
  assert.deepEqual(read([{ ...file, messages: ['p1', 'p1'] }]), {
    ok: false,
    reason: 'has a fork that repeats a message',
  });
  // Only a fork can name one: the chat itself comes first.
  assert.equal(parseThreadExport(JSON.stringify({ ...file, messages: ['p1'] }), newId).ok, false);
});

test('a small file cannot unpack into a huge one, while shared files are free', () => {
  const read = (message: object, forks: number) => {
    const file = { ...JSON.parse(exported()), messages: [message] };
    const fork = { ...file, messages: ['p1'] };
    return parseThreadExport(JSON.stringify({ ...file, forks: Array(forks).fill(fork) }), newId);
  };
  const long = { ...prompt, content: 'x'.repeat(1024 * 1024) };
  assert.equal(read(long, 20).ok, true);
  assert.deepEqual(read(long, MAX_IMPORT_FORKS), {
    ok: false,
    reason: 'has forks that are too large',
  });
  const dataUrl = `data:image/png;base64,${'A'.repeat(1024 * 1024)}`;
  const picture = { id: 'p', name: 'a.png', mediaType: 'image/png', size: 1, dataUrl };
  const withPicture = (url: string) => ({
    ...prompt,
    imageAttachments: [{ ...picture, dataUrl: url }],
  });
  assert.equal(read(withPicture(dataUrl), MAX_IMPORT_FORKS).ok, true);
  // These are stored in every message: one that is no file, and a video.
  assert.equal(read(withPicture(`${dataUrl}!`), MAX_IMPORT_FORKS).ok, false);
  const video_url = { url: dataUrl.replace('image/png', 'video/mp4'), status: 'ready' };
  const video = { ...prompt, type: 'video_url', video_url };
  assert.equal(read(video, MAX_IMPORT_FORKS).ok, false);
});

test('messages that repeat an id in one chat still get their own', () => {
  const result = parseThreadExport(exported({}, [prompt, { ...reply, id: 'p1' }]), newId);
  assert.ok(result.ok);
  assert.notEqual(result.chat.messages[0].id, result.chat.messages[1].id);
});

test('a reply that had memories still says so', () => {
  const read = (hadMemories: unknown) => {
    const answer = { ...reply, metadata: { ...reply.metadata, hadMemories } };
    const result = parseThreadExport(exported({}, [prompt, answer]), newId);
    return result.ok && result.chat.messages[1].metadata.hadMemories;
  };
  assert.equal(read(true), true);
  assert.equal(read('yes'), undefined);
});

test('drops links that could run script, and the citations that pointed at them', () => {
  const result = parseThreadExport(exported(), newId);
  assert.ok(result.ok);
  const answer = result.chat.messages[1];
  assert.deepEqual(answer.sources, [{ url: 'https://example.com', title: 'Example' }]);
  assert.deepEqual(answer.citations, [{ url: 'https://example.com', start: 0, end: 5 }]);
  assert.deepEqual(answer.unreadLinks, ['https://example.org']);
  assert.equal(answer.arePicturesLeftOut, true);
  assert.equal(answer.wereRefused, true);
});

test('a document that was left out stays out', () => {
  const result = parseThreadExport(exported({}, [{ ...prompt, isLeftOut: true }, reply]), newId);
  assert.ok(result.ok);
  assert.equal(result.chat.messages[0].isLeftOut, true);
});

test('a reply still streaming at export comes back interrupted, without live fields', () => {
  const result = parseThreadExport(exported(), newId);
  assert.ok(result.ok);
  const answer = result.chat.messages[1];
  assert.equal(answer.metadata.requestState, 'interrupted');
  assert.equal('webActivity' in answer, false);
});

test('an unknown model, or one with no known provider, starts on the default model', () => {
  for (const overrides of [{ modelProvider: 'acme' }, { modelProvider: undefined }, { model: 7 }]) {
    const result = parseThreadExport(exported(overrides), newId);
    assert.ok(result.ok);
    assert.equal(result.chat.settings.model, defaultModel);
    assert.equal(result.chat.settings.modelProvider, undefined);
    assert.equal(result.chat.settings.modelConfig, undefined);
  }
});

test('settings this version does not know fall back to defaults instead of failing', () => {
  const result = parseThreadExport(
    exported({ contextMessageLimit: 7, conversationContextMode: 'telepathy' }),
    newId
  );
  assert.ok(result.ok);
  assert.equal(result.chat.settings.contextMessageLimit, undefined);
  assert.equal(result.chat.settings.conversationContextMode, undefined);
});

test('refuses files that are not chat exports, with a reason', () => {
  assert.deepEqual(parseThreadExport('{oops', newId), { ok: false, reason: "isn't valid JSON" });
  assert.deepEqual(parseThreadExport('{"name":"x"}', newId), {
    ok: false,
    reason: "isn't a PolyChat chat export",
  });
  assert.deepEqual(parseThreadExport(exported({}, []), newId), {
    ok: false,
    reason: 'has no messages',
  });
});

test('refuses media whose link could run script, and drops such attachments', () => {
  const picture = {
    ...reply,
    type: 'image_url',
    image_url: { url: 'javascript:alert(1)', alt: '', size: '' },
  };
  const result = parseThreadExport(exported({}, [prompt, picture]), newId);
  assert.equal(result.ok, false);
  const attachment = {
    ...prompt,
    imageAttachments: [
      { id: 'a', name: 'x.png', mediaType: 'image/png', size: 3, dataUrl: 'javascript:1' },
    ],
  };
  const withAttachment = parseThreadExport(exported({}, [attachment]), newId);
  assert.ok(withAttachment.ok);
  assert.equal('imageAttachments' in withAttachment.chat.messages[0], false);
});

test('a picture keeps what it shows and where it is from, within limits', () => {
  const picture = {
    id: 'blue',
    name: 'x.png',
    mediaType: 'image/png',
    size: 3,
    dataUrl: 'data:image/png;base64,AAAA',
  };
  const read = (more: object) => {
    const message = { ...reply, fileAttachments: [{ ...picture, ...more }] };
    const result = parseThreadExport(exported({}, [prompt, message]), newId);
    assert.ok(result.ok);
    return result.chat.messages[1].fileAttachments?.[0];
  };
  const more = { description: 'a blue fox', madeFrom: ['fox'], editOf: 'fox' };
  assert.deepEqual(read(more), { ...picture, ...more });
  assert.deepEqual(read({}), picture);
  const crafted = read({ description: 'x'.repeat(9000), madeFrom: [1, ...'abcdef'], editOf: {} });
  assert.equal(crafted?.description?.length, 500);
  assert.deepEqual(crafted?.madeFrom, [...'abcd']);
  assert.equal(crafted?.editOf, undefined);
});

test('an edited picture still finds the one it was made from', () => {
  const made = {
    ...reply,
    id: 'old-id',
    type: 'image_url',
    image_url: { url: 'data:image/png;base64,AAAA', alt: '', size: '1:1' },
  };
  const file = { name: 'x.png', mediaType: 'image/png', size: 3, dataUrl: made.image_url.url };
  const asked = { ...prompt, imageAttachments: [{ ...file, id: 'copy', editOf: 'old-id' }] };
  const edited = {
    ...reply,
    fileAttachments: [{ ...file, id: 'blue', madeFrom: ['old-id', 'another'] }],
  };
  let next = 0;
  const result = parseThreadExport(exported({}, [made, asked, edited]), () => `new-${next++}`);
  assert.ok(result.ok);
  const { messages } = result.chat;
  assert.equal(messages[0].id, 'new-0');
  assert.equal(messages[1].imageAttachments?.[0].editOf, 'new-0');
  assert.deepEqual(messages[2].fileAttachments?.[0].madeFrom, ['new-0', 'another']);
});

test('knows a JSON file by its type or name', () => {
  assert.equal(isJsonFile({ name: 'chat.json', type: '' }), true);
  assert.equal(isJsonFile({ name: 'chat', type: 'application/json' }), true);
  assert.equal(isJsonFile({ name: 'chat.md', type: 'text/markdown' }), false);
});

test('every example chat, exported, imports again', () => {
  const { threads, messages } = createDemoWorkspace();
  for (const thread of threads) {
    const result = parseThreadExport(
      JSON.stringify({ thread, messages: messages[thread.id] ?? [] }),
      newId
    );
    assert.ok(result.ok, `${thread.metadata.name}: ${!result.ok && result.reason}`);
    const images = (list: readonly { foundImages?: unknown[] }[]) =>
      list.flatMap((m) => m.foundImages ?? []).length;
    assert.equal(images(result.chat.messages), images(messages[thread.id] ?? []));
  }
});

test('a field that does not fit is dropped, so it cannot break the chat', () => {
  const crafted = {
    ...reply,
    searchQueries: 'x',
    reasoning: 42,
    unknown: { anything: true },
    metadata: { ...reply.metadata, usage: { inputTokens: 'lots' }, timing: 'slow' },
  };
  const result = parseThreadExport(exported({}, [prompt, crafted]), newId);
  assert.ok(result.ok);
  const answer = result.chat.messages[1];
  assert.equal('searchQueries' in answer, false);
  assert.equal('reasoning' in answer, false);
  assert.equal('unknown' in answer, false);
  assert.deepEqual(answer.metadata.usage, {});
  assert.equal('timing' in answer.metadata, false);
});

test('a reply keeps what its time went to, unless that makes no sense', () => {
  const read = (timing: unknown) => {
    const timed = {
      ...reply,
      metadata: { ...reply.metadata, timing, requests: [{ actions: ['answer'], answerMs: 40 }] },
    };
    const result = parseThreadExport(exported({}, [prompt, timed]), newId);
    assert.ok(result.ok);
    return result.chat.messages[1].metadata;
  };
  const timing = { ttftMs: 5, totalMs: 90, thinkingMs: 20, toolsMs: 0, writingMs: 40 };
  assert.deepEqual(read(timing).timing, timing);
  assert.equal(read(timing).requests?.[0].answerMs, 40);
  assert.equal(read({ ...timing, toolsMs: -1 }).timing?.toolsMs, undefined);
});

test('a reply keeps what it cost, unless the price makes no sense', () => {
  const read = (cost: unknown) => {
    const priced = { ...reply, metadata: { ...reply.metadata, cost } };
    const result = parseThreadExport(exported({}, [prompt, priced]), newId);
    assert.ok(result.ok);
    return result.chat.messages[1].metadata.cost;
  };
  assert.deepEqual(read({ usd: 0.012, isEstimate: true }), { usd: 0.012, isEstimate: true });
  assert.deepEqual(read({ usd: 0 }), { usd: 0 });
  for (const cost of [{ usd: -1 }, { usd: '1' }, 5]) assert.equal(read(cost), undefined);
});

test('a reply keeps its requests, without the ones that make no sense', () => {
  const request = {
    actions: ['python'],
    model: 'm',
    id: 'gen-1',
    inputTokens: 5,
    cost: { usd: 0.1, isEstimate: true },
  };
  const requests = [request, { actions: ['hack'] }, 'x', { ...request, cost: { usd: -1 }, bad: 1 }];
  const crafted = { ...reply, metadata: { ...reply.metadata, requests } };
  const result = parseThreadExport(exported({}, [prompt, crafted]), newId);
  assert.ok(result.ok);
  const { cost: _none, ...unpriced } = request;
  assert.deepEqual(result.chat.messages[1].metadata.requests, [request, unpriced]);
});

test('a picture message without its picture is refused', () => {
  const picture = { ...reply, type: 'image_url' };
  assert.equal(parseThreadExport(exported({}, [prompt, picture]), newId).ok, false);
});

test('importing an imported chat again does not stack the suffix', () => {
  const json = JSON.parse(exported());
  json.thread.metadata.name = 'Trip plan (imported)';
  const result = parseThreadExport(JSON.stringify(json), newId);
  assert.ok(result.ok);
  assert.equal(result.chat.name, 'Trip plan');
});

test('found pictures keep only https images with a web page', () => {
  const image = { url: 'https://img.example/a.jpg', pageUrl: 'https://a.example/', query: 'a' };
  const crafted = {
    ...reply,
    foundImages: [
      image,
      { ...image, url: 'http://img.example/a.jpg' },
      { ...image, pageUrl: 'javascript:alert(1)' },
    ],
    metadata: { ...reply.metadata, firecrawlCredits: -4 },
  };
  const result = parseThreadExport(exported({}, [prompt, crafted]), newId);
  assert.ok(result.ok);
  assert.deepEqual(result.chat.messages[1].foundImages, [image]);
  assert.equal(result.chat.messages[1].metadata.firecrawlCredits, undefined);
});

test('found pictures are kept once each, and no more than a reply can find', () => {
  const foundImages = Array.from({ length: 80 }, (_, index) => ({
    url: `https://img.example/${Math.floor(index / 2)}.jpg`,
    pageUrl: 'https://a.example/',
    query: `q${index}`,
  }));
  const result = parseThreadExport(exported({}, [prompt, { ...reply, foundImages }]), newId);
  assert.ok(result.ok);
  const urls = result.chat.messages[1].foundImages?.map(({ url }) => url) ?? [];
  assert.equal(urls.length, 30);
  assert.equal(new Set(urls).size, 30);
});

test('Python runs come back checked: nothing is left running, and a bad chart is dropped', () => {
  const chart = { kind: 'bar', title: 'Sales', x: 'a', series: ['b'], rows: [['x', 1]] };
  const run = { id: 'same', code: 'print(1)', status: 'done', output: '1', charts: [chart] };
  const pythonRuns = [
    { ...run, note: 'No font' },
    { ...run, status: 'running' },
    { ...run, charts: [{ ...chart, rows: [['x', '<b>']] }] },
  ];
  const result = parseThreadExport(exported({}, [prompt, { ...reply, pythonRuns }]), newId);
  assert.ok(result.ok);
  const runs = result.chat.messages[1].pythonRuns ?? [];
  assert.deepEqual(
    runs.map(({ status, charts }) => [status, charts?.length ?? 0]),
    [
      ['done', 1],
      ['stopped', 1],
      ['done', 0],
    ]
  );
  assert.equal(new Set(runs.map(({ id }) => id)).size, 3);
  assert.equal(runs[0].note, 'No font');
});

test('a backup is known by its name, however the browser saved it', () => {
  for (const name of [
    'polychat-backup-2026-12-24.jsonl.gz',
    'polychat-backup-2026-12-24.jsonl (1).gz',
    'polychat-backup-2026-12-24(1).jsonl.gz',
    'polychat-backup-2026-12-24.jsonl',
  ]) {
    assert.ok(isBackupFile({ name }), name);
  }
  assert.ok(!isBackupFile({ name: 'chat.json' }));
  assert.ok(!isBackupFile({ name: 'archive.gz' }));
});

test('a picture that was missing when its chat was exported comes in as one, never as an SVG', () => {
  const read = (image_url: object) => {
    const result = parseThreadExport(
      exported({}, [prompt, { ...reply, type: 'image_url', image_url }]),
      newId
    );
    const answer = result.ok && result.chat.messages[1];
    return answer && answer.type === 'image_url' ? answer.image_url : undefined;
  };
  const fileId = 'f'.repeat(64);
  const picture = { alt: 'A cat', size: '1x1' };
  const kept = { ...picture, url: '', fileId, mediaType: 'image/png', bytes: 3 };
  assert.deepEqual(read(kept), kept);
  assert.deepEqual(read({ ...kept, mediaType: 'image/svg+xml' }), {
    ...picture,
    url: '',
    fileId,
    bytes: 3,
  });
  // Its size holds its place on the page, so one that no picture has is left out.
  const sized = { ...kept, width: 1600, height: 900 };
  assert.deepEqual(read(sized), sized);
  for (const size of [
    { width: 1e9 },
    { width: 1600.5 },
    { width: '1600' },
    { width: 9 },
    { height: 0 },
    { height: -900 },
    { height: undefined },
  ]) {
    assert.deepEqual(read({ ...sized, ...size }), kept);
  }
  const attached = { id: 'f', name: 'a.png', mediaType: 'image/png', size: 3, dataUrl: '', fileId };
  const readAttachment = (file: object) => {
    const result = parseThreadExport(
      exported({}, [{ ...prompt, imageAttachments: [file] }, reply]),
      newId
    );
    return result.ok ? result.chat.messages[0].imageAttachments?.[0] : undefined;
  };
  assert.deepEqual(readAttachment({ ...attached, width: 40, height: 30 }), {
    ...attached,
    width: 40,
    height: 30,
  });
  assert.deepEqual(readAttachment({ ...attached, width: 40, height: 1e6 }), attached);
  // Nor may the size it was asked for make its place endless.
  const asked = (size: string) => imageDimensions(read({ ...kept, size })!.size);
  assert.deepEqual(asked('1x99999'), [1, 20]);
  assert.deepEqual(asked('99999:1'), [2000, 100]);
  assert.deepEqual(asked('0x5'), [1024, 1024]);
  assert.deepEqual(asked('1536x1024'), [1536, 1024]);
  assert.deepEqual(asked('16:9'), [1600, 900]);
  // A file that is there decides for itself.
  const url = 'data:image/png;base64,AAAA';
  assert.deepEqual(read({ ...kept, url }), { ...picture, url });
  assert.deepEqual(read({ ...picture, url: '', fileId: '../settings' }), { ...picture, url: '' });
});

test('an import keeps what was searched for in a project, and none of its sources', () => {
  const read = (projectSearch: unknown) => {
    const result = parseThreadExport(
      exported({}, [prompt, { ...reply, projectSearch, projectActivity: { kind: 'read' } }]),
      newId
    );
    return result.ok ? result.chat.messages[1] : undefined;
  };
  const message = read({
    queries: ['refund'],
    sources: [{ mark: 'S1', title: 'Bank statement', chatId: 'a', messageId: 'b' }],
    citations: [{ mark: 'S1', at: 2 }],
    problem: 'partial',
  });
  assert.deepEqual(message?.projectSearch, { queries: ['refund'], problem: 'partial' });
  assert.ok(message && !('projectActivity' in message));
  assert.equal(read({ queries: 'x' })?.projectSearch, undefined);
});
