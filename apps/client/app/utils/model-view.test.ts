// Bundle with esbuild like chat-queue.test.ts, then run node's test runner.
import './storage.test-helper';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { afterEach, test } from 'node:test';
import type { ImageAttachment, modelProviderType } from 'utils';

import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { DOCX_MEDIA_TYPE, PARQUET_MEDIA_TYPE, PDF_MEDIA_TYPE, XLSX_MEDIA_TYPE } from '@/utils';
import { streamByokText } from './byok-providers';
import { getModelView, loadForModelView } from './model-view';
import { sendOfficeFilesAsText } from './python/chat-files';
import { hashFile, saveChatFile, setActiveWorkspaceAccount } from './storage';
import { stubFileReader } from './stored-files.test-stub';
import { toTextParts } from './text-parts';

stubFileReader();

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const toFile = (name: string, mediaType: string, bytes: Uint8Array | string): ImageAttachment => {
  const content = Buffer.from(bytes);
  return {
    id: name,
    name,
    mediaType: mediaType as ImageAttachment['mediaType'],
    size: content.length,
    dataUrl: `data:${mediaType};base64,${content.toString('base64')}`,
  };
};
const demo = (name: string) => readFile(`apps/client/public/demo/${name}`);
const files = {
  word: toFile('contract.docx', DOCX_MEDIA_TYPE, await demo('rental-contract.docx')),
  excel: toFile('survey.xlsx', XLSX_MEDIA_TYPE, await demo('staff-survey.xlsx')),
  csv: toFile('sales.csv', 'text/csv', await demo('bike-shop-sales.csv')),
  long: toFile('long.csv', 'text/csv', `a,b\n${'1,2\n'.repeat(5_000)}`),
  text: toFile('notes.txt', 'text/plain', 'The gate code is 4711.\nDo not share it.'),
  pdf: toFile('report.pdf', PDF_MEDIA_TYPE, '%PDF-1.7 a report'),
  broken: toFile('broken.docx', DOCX_MEDIA_TYPE, 'not a zip'),
};

const makeModel = (provider: modelProviderType, more: Partial<ModelOption> = {}): ModelOption =>
  ({
    name:
      provider === 'anthropic'
        ? 'claude-sonnet-5'
        : provider === 'google'
          ? 'gemini-3-flash'
          : 'gpt-5.5',
    text: 'A model',
    provider,
    type: 'text',
    disabled: false,
    supportsFiles: true,
    supportsVision: false,
    ...more,
  }) as ModelOption;

/** All text of the request that this file makes, and whether the file itself is in it. */
const send = async (file: ImageAttachment, model: ModelOption, pythonName?: string) => {
  let body = '';
  globalThis.fetch = async (_url, init) => {
    body ||= String(init?.body);
    return new Response('{"error":{"message":"Stop here"}}', { status: 401 });
  };
  const stream = await streamByokText({
    today: '2026-12-28',
    model: model.name as Parameters<typeof streamByokText>[0]['model'],
    provider: model.provider,
    readsPdfs: Boolean(model.supportsFiles),
    apiKey: 'test',
    profile: 'normal',
    language: 'en-US',
    prompt: 'Look',
    maxRetries: 0,
    imageAttachments: [file],
    ...(pythonName && {
      python: {
        files: [{ name: pythonName, dataUrl: file.dataUrl, size: file.size }],
        names: new Map([[file.id, pythonName]]),
        run: () => Promise.reject(new Error('Not run')),
      } as unknown as Parameters<typeof streamByokText>[0]['python'],
    }),
  });
  const reader = stream.getReader();
  try {
    while (!(await reader.read()).done);
  } catch {
    // The stub refuses every request.
  }
  assert.ok(body, 'a request was made');
  const texts: string[] = [];
  const collect = (value: unknown): void => {
    if (typeof value === 'string') texts.push(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  collect(JSON.parse(body));
  return { text: texts.join('\n'), hasFile: body.includes(file.dataUrl.split(',')[1]) };
};

test('the text shown is word for word in the request, for every file and service', async () => {
  for (const provider of ['anthropic', 'openai', 'google'] as const) {
    const model = makeModel(provider);
    for (const [kind, file] of Object.entries(files)) {
      for (const pythonName of [undefined, `renamed-${file.name}`]) {
        const runsPython = Boolean(pythonName);
        const name = kind === 'text' ? undefined : pythonName;
        const view = await getModelView(file, {
          model,
          isFree: false,
          runsPython,
          pythonName: name,
        });
        const sent = await send(file, model, name);
        const label = `${kind} to ${provider} ${runsPython ? 'with' : 'without'} Python`;
        const goesAsIs = view.line.startsWith('This model gets the file as it is');
        assert.equal(sent.hasFile, goesAsIs || kind === 'pdf', label);
        if (goesAsIs) assert.equal(provider, 'google', label);
        else if (view.text !== undefined) assert.ok(sent.text.includes(view.text), label);
        else assert.equal(kind, 'pdf', label);
      }
    }
  }
});

test('a free model is shown what the prompt carries', async () => {
  const model = makeModel('google');
  for (const file of [files.word, files.excel]) {
    const view = await getModelView(file, { model, isFree: true, runsPython: false });
    const [sent] =
      (await sendOfficeFilesAsText([
        { role: 'user', content: 'Look', imageAttachments: [file] },
      ])) ?? [];
    assert.equal(sent.content, `${view.text}\n\nLook`);
    assert.match(view.line, /It can get less in a long message/);
  }
});

test('a file over what free models take is not said to be sent', async () => {
  const reader = { model: makeModel('google'), isFree: true, runsPython: false };
  for (const file of [files.pdf, files.csv]) {
    const view = await getModelView({ ...file, size: 3 * 1024 * 1024 }, reader);
    assert.match(view.line, /up to 2 MB .* can't be sent/);
    assert.equal(view.text, undefined);
  }
  // Only text from these is sent.
  assert.ok((await getModelView({ ...files.word, size: 3 * 1024 * 1024 }, reader)).text);
});

test('only the start of a long text file is loaded, and it reads the same', async () => {
  const content = `a,b\n${'\u00e9,2\n'.repeat(500_000)}`;
  const whole = toFile('big.csv', 'text/csv', content);
  const blob = new Blob([content], { type: 'text/csv' });
  const fileId = await hashFile(blob);
  setActiveWorkspaceAccount('test');
  assert.equal(await saveChatFile(fileId, blob), 'saved');
  const stored = { ...whole, dataUrl: '', fileId };
  const loaded = await loadForModelView(stored);
  assert.ok(loaded && loaded.dataUrl.length < whole.dataUrl.length);
  for (const pythonName of [undefined, 'big.csv']) {
    const reader = {
      model: makeModel('openai'),
      isFree: false,
      runsPython: Boolean(pythonName),
      pythonName,
    };
    assert.deepEqual(await getModelView(loaded, reader), await getModelView(whole, reader));
  }
  assert.equal(await loadForModelView({ ...stored, fileId: '0'.repeat(64) }), undefined);
});

test('the line says when only the start is sent, and that Python has the rest', async () => {
  const model = makeModel('anthropic');
  const read = (file: ImageAttachment, pythonName?: string) =>
    getModelView(file, { model, isFree: false, runsPython: Boolean(pythonName), pythonName });
  assert.equal((await read(files.long)).line, 'This model gets this text.');
  assert.equal(
    (await read(files.long, 'long.csv')).line,
    'This model gets only the start of the file. Python can open the whole file.'
  );
  assert.equal((await read(files.word)).line, 'This model gets this text.');
});

test('a PDF is said to go as pages only when it does', async () => {
  const read = (file: ImageAttachment, more: object, model = makeModel('anthropic')) =>
    getModelView(file, { model, isFree: false, runsPython: false, ...more });
  const seen = await read(files.pdf, {});
  assert.match(seen.line, /gets the pages themselves/);
  assert.equal(seen.text, undefined);

  const blind = makeModel('deepseek', { supportsFiles: false });
  assert.match((await read(files.pdf, {}, blind)).line, /can't take this file/);
  const byPython = await read(files.pdf, { runsPython: true, pythonName: 'report.pdf' }, blind);
  assert.match(byPython.line, /can't see the pages\. Python can read their text/);
  assert.match(byPython.text ?? '', /^Attached file: report\.pdf .*You can't see its pages now/);

  const locked = await read(files.pdf, { isLocked: true });
  assert.match(locked.line, /locked with a password, so the model probably can't read it/);
  const lockedForPython = await read(
    files.pdf,
    { isLocked: true, runsPython: true, pythonName: 'report.pdf' },
    blind
  );
  assert.match(lockedForPython.line, /the model and Python probably can't/);
  assert.equal(lockedForPython.text, byPython.text);

  const large = { ...files.pdf, size: 95_000_000 };
  assert.match((await read(large, {})).line, /too large for/);
  assert.match(
    (await read(large, { runsPython: true, pythonName: 'report.pdf' })).line,
    /too large for .* Python can read/
  );
  // Attached again, its pages are tried again: only follow-ups leave them out.
  const refused = await read(files.pdf, { wasRefused: true });
  assert.match(
    refused.line,
    /gets the pages themselves.*refused its pages before, so later messages/
  );
  assert.equal(refused.text, undefined);
  assert.doesNotMatch((await read(files.pdf, { wasRefused: true, isFree: true })).line, /refused/);
});

test('image models and unknown files are told apart', async () => {
  const image = makeModel('openai', { type: 'image', supportsFiles: false });
  const view = await getModelView(files.word, { model: image, isFree: false, runsPython: false });
  assert.deepEqual(view, { line: "This model can't take this file." });
  const parquet = toFile('x.parquet', PARQUET_MEDIA_TYPE, 'PAR1');
  const blind = makeModel('openai', { supportsFiles: false });
  assert.match(
    (await getModelView(parquet, { model: blind, isFree: false, runsPython: false })).line,
    /can't take/
  );
});

test('a long text is split without losing or cutting anything', () => {
  assert.deepEqual(toTextParts('One\nTwo'), ['One\nTwo']);
  const lines = Array.from({ length: 3_000 }, (_, at) => `Line ${at}`).join('\n');
  assert.equal(toTextParts(lines).join('\n'), lines);
  const emoji = '\u{1f600}'.repeat(5_001);
  const parts = toTextParts(`a${emoji}`);
  assert.equal(parts.join(''), `a${emoji}`);
  assert.ok(parts.every((part) => part.length <= 4_000 && part.isWellFormed()));
});
