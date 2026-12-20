// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/file-drop-target.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/file-drop-target.test.mjs
//   node --test /tmp/file-drop-target.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickDropTarget, type DropTargetCandidate } from './file-drop-target';

const sidebar: DropTargetCandidate = {
  scope: 'area',
  available: true,
  under: false,
  accepts: true,
};
const composer: DropTargetCandidate = {
  scope: 'page',
  available: true,
  under: false,
  accepts: true,
};

test('an area target takes the drag only while it is over it', () => {
  assert.equal(pickDropTarget([composer, { ...sidebar, under: true }]), 1);
  assert.equal(pickDropTarget([composer, sidebar]), 0);
});

test('a page target takes the drag anywhere, not just over itself', () => {
  assert.equal(pickDropTarget([composer]), 0);
});

test('nothing takes the drag when the only target is covered or gone', () => {
  assert.equal(pickDropTarget([{ ...composer, available: false }]), -1);
  assert.equal(pickDropTarget([sidebar]), -1);
  assert.equal(pickDropTarget([]), -1);
});

test('a covered area falls through to the page target', () => {
  assert.equal(pickDropTarget([composer, { ...sidebar, under: true, available: false }]), 0);
});

test('files an area refuses fall through to the page target', () => {
  assert.equal(pickDropTarget([composer, { ...sidebar, under: true, accepts: false }]), 0);
});

test('of two page targets the newest wins', () => {
  assert.equal(pickDropTarget([composer, { ...composer }]), 1);
});
