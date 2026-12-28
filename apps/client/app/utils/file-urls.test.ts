// Bundle with esbuild, then run node's test runner
// (see chat-queue.test.ts for the command).
import { changeReads } from './storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import type { ImageAttachment } from 'utils';

import { getFileUrlKey, holdFileUrl, peekFileUrl } from './file-urls';
import { hashFile, saveChatFile, setActiveWorkspaceAccount } from './storage';

const live = new Set<string>();
let made = 0;
Object.assign(URL, {
  createObjectURL: () => {
    const url = `blob:${(made += 1)}`;
    live.add(url);
    return url;
  },
  revokeObjectURL: (url: string) => assert.ok(live.delete(url), `${url} was revoked twice`),
});
Object.assign(globalThis, {
  Image: class {
    naturalWidth = 40;
    naturalHeight = 30;
    onload?: () => void;
    set src(_url: string) {
      queueMicrotask(() => this.onload?.());
    }
  },
});

mock.timers.enable({ apis: ['setTimeout'] });

let account = 0;
beforeEach(() => {
  changeReads('fileData', null);
  live.clear();
  made = 0;
  setActiveWorkspaceAccount(`urls-${(account += 1)}`);
});

const keep = async (content: string, mediaType = 'image/png'): Promise<ImageAttachment> => {
  const blob = new Blob([content], { type: mediaType });
  const fileId = await hashFile(blob);
  assert.equal(await saveChatFile(fileId, blob), 'saved');
  return { id: content, name: content, mediaType, size: blob.size, dataUrl: '', fileId } as never;
};
const hold = (file: ImageAttachment, onRead = () => {}) =>
  holdFileUrl(getFileUrlKey(file), file, onRead);
const peek = (file: ImageAttachment) => peekFileUrl(getFileUrlKey(file));
/** Notes the files read. The first is held up until the function it gives is called. */
const recordReads = (reads: string[]) => {
  let finish = () => {};
  const held = new Promise<void>((resolve) => (finish = resolve));
  changeReads('fileData', (row: { id: string; blob: Blob }) => {
    reads.push(row.id);
    if (reads.length > 1) return row;
    const blob = row.blob.slice();
    const read = blob.arrayBuffer.bind(blob);
    return { ...row, blob: Object.assign(blob, { arrayBuffer: () => held.then(read) }) };
  });
  return finish;
};
/** Waits for `done`, however slow the machine is, then a little more for what should not happen. */
const settle = async (done: () => boolean) => {
  const end = Date.now() + 10_000;
  while (!done() && Date.now() < end) await new Promise(setImmediate);
  for (let at = 0; at < 60; at += 1) await new Promise(setImmediate);
};

test('all that show a picture share one address, revoked 30 seconds after the last', async () => {
  const file = await keep('a');
  let told = 0;
  const releases = [1, 2, 3].map(() => hold(file, () => (told += 1)));
  assert.equal(peek(file), undefined);
  await settle(() => told === 3);
  assert.equal(told, 3);
  assert.deepEqual(peek(file), {
    url: 'blob:1',
    type: 'image/png',
    size: 1,
    width: 40,
    height: 30,
  });
  releases[0]();
  releases[1]();
  // Released twice by one place, it still counts once.
  releases[1]();
  mock.timers.tick(60_000);
  assert.deepEqual([...live], ['blob:1']);

  releases[2]();
  mock.timers.tick(29_000);
  assert.equal(live.size, 1);
  // Shown again in time, it is the same one.
  const again = hold(file);
  mock.timers.tick(60_000);
  assert.equal(peek(file)?.url, 'blob:1');
  again();
  mock.timers.tick(30_000);
  assert.equal(live.size, 0);
  assert.equal(peek(file), undefined);
  assert.equal(made, 1);
});

test('a picture that is no longer shown is not read, and leaves no address', async () => {
  const [first, second, third] = [await keep('a'), await keep('b'), await keep('c')];
  const reads: string[] = [];
  const finish = recordReads(reads);
  const releases = [hold(first), hold(second), hold(third)];
  await settle(() => reads.length === 1);
  // One at a time, the last first: a chat opens at its end.
  assert.deepEqual(reads, [third.fileId]);
  releases[1]();
  releases[2]();
  mock.timers.tick(30_000);
  finish();
  await settle(() => Boolean(peek(first)));
  assert.deepEqual(reads, [third.fileId, first.fileId]);
  assert.deepEqual([...live], [peek(first)?.url]);
  releases[0]();
  mock.timers.tick(30_000);
  assert.equal(live.size, 0);
});

test('a picture asked for again while it waits is read before the others', async () => {
  const files = [await keep('a'), await keep('b'), await keep('c'), await keep('d')];
  const reads: string[] = [];
  const finish = recordReads(reads);
  const releases = files.map((file) => hold(file));
  await settle(() => reads.length === 1);
  // The last one is being read. The first is now shown in a second place.
  releases.push(hold(files[0]), hold(files[3]));
  finish();
  await settle(() => made === 4);
  assert.deepEqual(
    reads,
    [3, 0, 2, 1].map((at) => files[at].fileId)
  );
  assert.equal(made, 4);
  releases.forEach((release) => release());
});

test('a missing picture says so, and is looked for again the next time', async () => {
  const file = await keep('a');
  const gone = { ...file, fileId: await hashFile(new Blob(['b'])) };
  const release = hold(gone);
  await settle(() => peek(gone) === null);
  assert.equal(peek(gone), null);
  release();
  assert.equal(peek(gone), undefined);
  await keep('b');
  const again = hold(gone);
  await settle(() => Boolean(peek(gone)));
  assert.ok(peek(gone));
  again();
});

test('a picture keeps its own type, whatever it holds or was first kept as', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
  const file = await keep(svg, 'image/svg+xml');
  const asPng = { ...file, mediaType: 'image/png' as const };
  const releases = [hold(file), hold(asPng)];
  await settle(() => Boolean(peek(asPng)) && peek(file) === null);
  assert.equal(peek(asPng)?.type, 'image/png');
  // An SVG is a download only.
  assert.equal(peek(file), null);
  assert.equal(made, 1);
  releases.forEach((release) => release());
});

test('another account does not see the pictures of this one', async () => {
  const file = await keep('a');
  const release = hold(file);
  await settle(() => Boolean(peek(file)));
  assert.ok(peek(file));
  setActiveWorkspaceAccount('someone-else');
  assert.equal(peek(file), undefined);
  release();
});
