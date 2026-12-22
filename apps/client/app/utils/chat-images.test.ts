// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/chat-images.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/chat-images.test.mjs
//   node --test /tmp/chat-images.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { IMessage } from '@/store/index';
import { getChatImages } from './chat-images';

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
