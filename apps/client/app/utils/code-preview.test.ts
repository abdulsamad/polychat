// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/code-preview.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/code-preview.test.mjs
//   node --test /tmp/code-preview.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildHtmlPreviewDocument,
  getPreviewKind,
  hasClosingFence,
  htmlPreviewPolicy,
  maxPreviewHeight,
  minPreviewHeight,
  previewHeightMessage,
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

test('the preview policy blocks network calls, form posts and external images', () => {
  const directives = new Map(
    htmlPreviewPolicy.split('; ').map((directive) => {
      const [name, ...values] = directive.split(' ');
      return [name, values] as const;
    })
  );

  assert.deepEqual(directives.get('default-src'), ["'none'"]);
  assert.deepEqual(directives.get('connect-src'), ["'none'"]);
  assert.deepEqual(directives.get('form-action'), ["'none'"]);
  assert.deepEqual(directives.get('img-src'), ['data:', 'blob:']);
  assert.ok(!htmlPreviewPolicy.includes("'self'"));
  // Nothing double-quoted, which would end the meta tag's content attribute early.
  assert.ok(!htmlPreviewPolicy.includes('"'));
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
