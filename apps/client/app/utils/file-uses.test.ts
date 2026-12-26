// Bundle with esbuild, then run node's test runner (see python/document-text.test.ts for the
// command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { IMessage } from '@/store';
import { demoFiles } from './demo-files';
import { toFileUses } from './file-uses';

const message = (extra: object, role = 'user') =>
  ({
    id: 'm',
    role,
    type: 'text',
    content: '',
    metadata: { timestamp: 7 },
    ...extra,
  }) as unknown as IMessage;
const file = (mediaType: string, extra: object = {}) => ({
  id: 'f',
  name: 'f',
  mediaType,
  size: 3,
  dataUrl: '',
  fileId: 'a'.repeat(64),
  ...extra,
});

test('every file of a message is told by its place, kind and who it came from', () => {
  const types = {
    'image/png': 'picture',
    'text/csv': 'data',
    'application/json': 'data',
    'application/pdf': 'pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
    'text/markdown': 'text',
    'video/mp4': 'video',
    'application/zip': 'other',
  };
  const uses = toFileUses(
    'me',
    'c',
    message({ imageAttachments: Object.keys(types).map((type) => file(type)) })
  );
  assert.deepEqual(
    uses.map(({ kind }) => kind),
    Object.values(types)
  );
  assert.deepEqual(uses[1], {
    account: 'me',
    owner: 'chat:c',
    item: 'm',
    slot: 'image:1',
    fileId: 'a'.repeat(64),
    kind: 'data',
    name: 'f',
    mediaType: 'text/csv',
    size: 3,
    createdAt: 7,
    origin: 'attached',
  });
  const [made] = toFileUses(
    'me',
    'c',
    message({ fileAttachments: [file('text/csv')] }, 'assistant')
  );
  assert.deepEqual([made.slot, made.origin], ['file:0', 'made']);
});

test('generated pictures and videos count, and one still in its message has no file', () => {
  const picture = (image_url: object) =>
    toFileUses('me', 'c', message({ type: 'image_url', image_url }, 'assistant'));
  const [kept] = picture({ url: '', fileId: 'b', mediaType: 'image/webp', bytes: 9 });
  assert.deepEqual([kept.slot, kept.fileId, kept.size], ['picture', 'b', 9]);
  const [inside] = picture({ url: 'data:image/png;base64,aGk=' });
  assert.ok(inside && !('fileId' in inside));
  const video = { url: 'https://x', mediaType: 'video/mp4', size: 5, jobId: 'job' };
  const [use] = toFileUses(
    'me',
    'c',
    message({ type: 'video_url', video_url: video }, 'assistant')
  );
  assert.deepEqual([use.slot, use.jobId, use.kind], ['video', 'job', 'video']);
});

test("examples' files and pictures found on the web are left out", () => {
  const [demoId] = Object.keys(demoFiles);
  assert.deepEqual(
    toFileUses(
      'me',
      'c',
      message({
        imageAttachments: [
          file('image/webp', { dataUrl: '/demo/a.webp', fileId: undefined }),
          file('text/csv', { fileId: demoId }),
        ],
        foundImages: [{ url: 'https://example.com/a.png' }],
      })
    ),
    []
  );
});
