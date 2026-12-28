// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/chat-images.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/chat-images.test.mjs
//   node --test /tmp/chat-images.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { IMessage } from '@/store/index';
import { getChatImages, isViewableAttachment, resolutionOf } from './chat-images';

const attachment = (id: string, mediaType = 'image/png') => ({
  id,
  name: `${id}.png`,
  mediaType,
  size: 10,
  dataUrl: `data:${mediaType};base64,AAAA`,
});

const message = (id: string, extra: Partial<IMessage>) =>
  ({ id, role: 'user', content: '', type: 'text', metadata: {}, ...extra }) as unknown as IMessage;

test('pictures come in the order the chat shows them', () => {
  const messages = [
    message('m1', { imageAttachments: [attachment('a1'), attachment('a2')] }),
    message('m2', {
      role: 'assistant',
      type: 'image_url',
      image_url: { url: 'data:image/png;base64,BBBB', alt: 'A cat', size: '1024x1024' },
    } as Partial<IMessage>),
    message('m3', {
      role: 'assistant',
      fileAttachments: [attachment('doc', 'application/pdf'), attachment('made')],
    }),
  ];
  assert.deepEqual(
    getChatImages(messages).map(({ id }) => id),
    ['m1:a1', 'm1:a2', 'm2:image', 'm3:made']
  );
  assert.deepEqual(getChatImages(messages)[2], {
    id: 'm2:image',
    url: 'data:image/png;base64,BBBB',
    alt: 'A cat',
    size: '1024x1024',
  });
});

test('a generated image with no picture left is skipped', () => {
  const gone = message('m1', {
    type: 'image_url',
    image_url: { url: '', alt: '', size: '1024x1024' },
  } as Partial<IMessage>);
  assert.deepEqual(getChatImages([gone]), []);
});

test('pictures found on the web come last in their message, with their page', () => {
  const found = message('m1', {
    role: 'assistant',
    fileAttachments: [attachment('made')],
    foundImages: [
      { url: 'https://img.example/a.jpg', pageUrl: 'https://a.example/', title: 'A', query: 'q' },
    ],
  });
  assert.deepEqual(getChatImages([found])[1], {
    id: 'm1:found-0',
    url: 'https://img.example/a.jpg',
    alt: 'A',
    pageUrl: 'https://a.example/',
  });
});

test('pictures kept apart from their messages are listed the same, by their file', () => {
  const fileId = 'f'.repeat(64);
  const kept = { ...attachment('a1'), dataUrl: '', fileId };
  const messages = [
    message('m1', { imageAttachments: [kept, { ...kept, id: 'svg', mediaType: 'image/svg+xml' }] }),
    message('m2', {
      type: 'image_url',
      image_url: { url: '', fileId, mediaType: 'image/webp', bytes: 3, alt: 'A cat', size: '1x1' },
    } as Partial<IMessage>),
  ];
  assert.deepEqual(getChatImages(messages), [
    { id: 'm1:a1', url: '', alt: 'a1.png', name: 'a1.png', fileId, mediaType: 'image/png' },
    {
      id: 'm2:image',
      url: '',
      fileId,
      mediaType: 'image/webp',
      bytes: 3,
      alt: 'A cat',
      size: '1x1',
    },
  ]);
  assert.equal(isViewableAttachment({ ...kept, fileId: undefined }), false);
});

test('a found picture shows its size, except an SVG or one whose size is unknown', () => {
  assert.equal(resolutionOf('https://a.example/cat.jpg', 1920, 1080), '1920 x 1080');
  assert.equal(resolutionOf('https://a.example/cat.jpg', 0, 0), undefined);
  assert.equal(resolutionOf('https://a.example/logo.SVG?v=2', 300, 150), undefined);
  assert.equal(resolutionOf('https://a.example/logo.svg.png', 300, 150), '300 x 150');
});
