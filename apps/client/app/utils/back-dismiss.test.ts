// Bundle with esbuild, then run node's test runner:
//   esbuild apps/client/app/utils/back-dismiss.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/back-dismiss.test.mjs
//   node --test /tmp/back-dismiss.test.mjs
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { addBackLayer } from './back-dismiss';

let live: FakeWatcher[] = [];

class FakeWatcher {
  onclose: (() => void) | null = null;
  constructor() {
    live.push(this);
  }
  destroy() {
    live = live.filter((watcher) => watcher !== this);
  }
}

/** A back press. Returns false when nothing took it, so the browser would leave the page. */
const pressBack = () => {
  const watcher = live.at(-1);
  if (!watcher) return false;
  watcher.destroy();
  watcher.onclose?.();
  return true;
};

beforeEach(() => {
  live = [];
  Object.assign(globalThis, { CloseWatcher: FakeWatcher });
});

test('closes one layer per press, topmost first, then lets back through', () => {
  const closed: string[] = [];
  const open = (name: string) => {
    const remove = addBackLayer(() => {
      closed.push(name);
      remove();
    });
  };
  open('sidebar');
  open('menu');
  open('confirm');
  assert.equal(live.length, 1);

  assert.ok(pressBack());
  assert.deepEqual(closed, ['confirm']);
  assert.ok(pressBack());
  assert.ok(pressBack());
  assert.deepEqual(closed, ['confirm', 'menu', 'sidebar']);
  assert.equal(pressBack(), false);
});

test('a layer that stays open takes the next press too', () => {
  let presses = 0;
  const remove = addBackLayer(() => {
    presses += 1;
  });
  pressBack();
  pressBack();
  assert.equal(presses, 2);
  remove();
  assert.equal(live.length, 0);
});

test('a layer closed another way leaves nothing behind, whatever the order', () => {
  const removeUnder = addBackLayer(() => assert.fail('already closed'));
  let isTopPressed = false;
  const removeTop = addBackLayer(() => {
    isTopPressed = true;
  });
  removeUnder();
  removeUnder();
  assert.ok(pressBack());
  assert.ok(isTopPressed);
  removeTop();
  assert.equal(pressBack(), false);
});

test('a page layer that opens under a dialog waits for it to close', () => {
  const closed: string[] = [];
  const open = (name: string, isPage?: boolean) => {
    const remove = addBackLayer(() => {
      closed.push(name);
      remove();
    }, isPage);
  };
  open('overview', true);
  open('settings');
  open('menu');
  open('suite results', true);
  while (pressBack());
  assert.deepEqual(closed, ['menu', 'settings', 'suite results', 'overview']);
});

test('does nothing where the browser has no CloseWatcher', () => {
  Object.assign(globalThis, { CloseWatcher: undefined });
  const remove = addBackLayer(() => assert.fail('never pressed'));
  assert.equal(live.length, 0);
  remove();
});
