// The client has no test runner, so bundle first, then run with node's test runner:
//   esbuild apps/client/app/utils/web-links.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/web-links.test.mjs
//   node --test /tmp/web-links.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasWebLink, splitWebLinks } from './web-links';

const links = (text: string) => splitWebLinks(text).flatMap(({ href }) => (href ? [href] : []));

test('the parts give back the text exactly', () => {
  for (const text of [
    'See https://example.com/a?b=1#c, then reply.',
    'Two: http://a.io and https://b.dev/x.',
    'none here',
    '',
    '(https://en.wikipedia.org/wiki/Foo_(bar))',
  ])
    assert.equal(
      splitWebLinks(text)
        .map((part) => part.text)
        .join(''),
      text
    );
});

test('finds http and https links and leaves the sentence punctuation out', () => {
  assert.deepEqual(links('See https://example.com/a?b=1#c, then reply.'), [
    'https://example.com/a?b=1#c',
  ]);
  assert.deepEqual(links('Two: http://a.io and https://b.dev/x.'), [
    'http://a.io',
    'https://b.dev/x',
  ]);
  assert.deepEqual(links('Really? https://example.com!?'), ['https://example.com']);
});

test('keeps closing brackets the link opened, drops the ones around it', () => {
  assert.deepEqual(links('(https://en.wikipedia.org/wiki/Foo_(bar))'), [
    'https://en.wikipedia.org/wiki/Foo_(bar)',
  ]);
  assert.deepEqual(links('[see https://example.com/docs]'), ['https://example.com/docs']);
});

test('only http and https links with a dotted host become links', () => {
  for (const text of [
    'javascript:alert(1)',
    'ftp://example.com/file',
    'mailto:me@example.com',
    'http://localhost:3000',
    'https://.',
    'example.com without a scheme',
  ])
    assert.deepEqual(links(text), [], text);
});

test('hasWebLink agrees with what shows as a link', () => {
  assert.equal(hasWebLink('read https://example.com please'), true);
  assert.equal(hasWebLink('http://localhost:3000'), false);
});
