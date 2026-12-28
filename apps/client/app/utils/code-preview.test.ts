// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/code-preview.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/code-preview.test.mjs
//   node --test /tmp/code-preview.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildHtmlPreviewDocument,
  describePreviewBlocks,
  getPreviewKind,
  hasClosingFence,
  getHtmlPreviewPolicy,
  maxPreviewHeight,
  minPreviewHeight,
  previewBlockedMessage,
  previewHeightMessage,
  readPreviewBlocks,
  readPreviewHeight,
} from './code-preview';

test('only HTML, SVG and Mermaid blocks have a preview', () => {
  assert.equal(getPreviewKind('html'), 'html');
  assert.equal(getPreviewKind('HTM'), 'html');
  assert.equal(getPreviewKind('mermaid'), 'mermaid');
  assert.equal(getPreviewKind('mmd'), 'mermaid');
  assert.equal(getPreviewKind('svg'), 'svg');
  for (const language of ['js', 'javascript', 'css', 'xml', 'jsx', 'text']) {
    assert.equal(getPreviewKind(language), undefined, language);
  }
});

test('a block counts as complete only once its closing fence arrives', () => {
  assert.equal(hasClosingFence('```html\n<p>hi</p>\n```'), true);
  assert.equal(hasClosingFence('~~~mermaid\ngraph TD\n~~~'), true);
  assert.equal(hasClosingFence('````html\n```\n````'), true);
  // Still streaming: no closing line yet, or only part of it.
  assert.equal(hasClosingFence('```html\n<p>hi</p>'), false);
  assert.equal(hasClosingFence('```html\n<p>hi</p>\n``'), false);
  assert.equal(hasClosingFence('```html\n<p>hi</p>\n'), false);
  assert.equal(hasClosingFence('```html'), false);
  // A shorter or different fence does not close a longer one.
  assert.equal(hasClosingFence('````html\n<p>hi</p>\n```'), false);
  assert.equal(hasClosingFence('```html\n<p>hi</p>\n~~~'), false);
  // Inside a blockquote or a list item.
  assert.equal(hasClosingFence('```html\n> <p>hi</p>\n> ```'), true);
  assert.equal(hasClosingFence('```html\n   <p>hi</p>\n   ```'), true);
});

test('the preview policy is in force before the reply code runs', () => {
  const code = '<!DOCTYPE html><html><head><script>fetch("/api")</script></head></html>';
  const document = buildHtmlPreviewDocument(code);
  const policyAt = document.indexOf('http-equiv="Content-Security-Policy"');

  assert.ok(document.startsWith('<!doctype html>'));
  assert.ok(policyAt > 0 && policyAt < document.indexOf(code));
  assert.ok(document.endsWith(code));
  assert.ok(document.includes('<meta name="referrer" content="no-referrer">'));
});

const readDirectives = (policy: string) =>
  new Map(
    policy.split('; ').map((directive) => {
      const [name, ...values] = directive.split(' ');
      return [name, values] as const;
    })
  );

test('the preview policy blocks network calls, form posts and external images', () => {
  const policy = getHtmlPreviewPolicy();
  const directives = readDirectives(policy);

  assert.deepEqual(directives.get('default-src'), ["'none'"]);
  assert.deepEqual(directives.get('connect-src'), ["'none'"]);
  assert.deepEqual(directives.get('form-action'), ["'none'"]);
  assert.deepEqual(directives.get('img-src'), ['data:', 'blob:']);
  assert.ok(!policy.includes("'self'"));
  // Nothing double-quoted, which would end the meta tag's content attribute early.
  assert.ok(!policy.includes('"'));
  assert.ok(buildHtmlPreviewDocument('<p>hi</p>').includes(`content="${policy}"`));
});

test('loading images allows https images and nothing else', () => {
  const blocked = readDirectives(getHtmlPreviewPolicy());
  const allowed = readDirectives(getHtmlPreviewPolicy({ remoteImages: true }));

  assert.deepEqual(allowed.get('img-src'), ['data:', 'blob:', 'https:']);
  for (const [name, values] of blocked) {
    if (name !== 'img-src') assert.deepEqual(allowed.get(name), values, name);
  }
  assert.ok(
    buildHtmlPreviewDocument('<p>hi</p>', { remoteImages: true }).includes(
      `content="${getHtmlPreviewPolicy({ remoteImages: true })}"`
    )
  );
});

test('blocks are read only from the expected message, and only known ones', () => {
  const read = (blocks: unknown) => readPreviewBlocks({ type: previewBlockedMessage, blocks });
  assert.deepEqual(read(['form', 'images']), ['images', 'form']);
  assert.deepEqual(read(['Visit evil.example', 'toString', 'form', 'form']), ['form']);
  assert.deepEqual(read('form'), []);
  assert.deepEqual(readPreviewBlocks({ type: previewHeightMessage, blocks: ['form'] }), []);
  assert.deepEqual(readPreviewBlocks(null), []);
});

test('the notice names what was blocked, and leaves images to their own bar', () => {
  assert.equal(describePreviewBlocks([]), undefined);
  assert.equal(describePreviewBlocks(['images']), undefined);
  assert.equal(
    describePreviewBlocks(['images', 'form', 'storage']),
    "This page tried to send a form and use browser storage. Previews can't do that. Download it to try it in your browser."
  );
});

test('preview heights are read only from the expected message and kept in bounds', () => {
  assert.equal(readPreviewHeight({ type: previewHeightMessage, height: 300.2 }), 301);
  assert.equal(readPreviewHeight({ type: previewHeightMessage, height: 5 }), minPreviewHeight);
  assert.equal(readPreviewHeight({ type: previewHeightMessage, height: 1e9 }), maxPreviewHeight);
  assert.equal(readPreviewHeight({ type: previewHeightMessage, height: Infinity }), undefined);
  assert.equal(readPreviewHeight({ type: previewHeightMessage, height: '300' }), undefined);
  assert.equal(readPreviewHeight({ type: 'other', height: 300 }), undefined);
  assert.equal(readPreviewHeight(null), undefined);
  assert.equal(readPreviewHeight('polychat:preview-height'), undefined);
});
