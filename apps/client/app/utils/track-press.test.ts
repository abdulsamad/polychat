/**
 * Bundle and run (Node 22+), from the repository root:
 *   esbuild apps/client/app/utils/track-press.test.ts --bundle --platform=node --format=esm \
 *     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/track-press.test.mjs
 *   node --test /tmp/track-press.test.mjs
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { trackPress } from './track-press';

const setup = () => {
  const page = new EventTarget();
  Object.assign(globalThis, { window: page });
  const element = new EventTarget();
  const word = new EventTarget();
  let isPressed = false;
  const stop = trackPress(element as HTMLElement, (pressed) => {
    isPressed = pressed;
  });
  const send = (to: EventTarget, type: string, fields: object) =>
    to.dispatchEvent(Object.assign(new Event(type), fields));
  // Node has no DOM tree, so a touch on a word is sent to the element with the word as its target.
  const touchStart = (identifier: number) => {
    const event = Object.assign(new Event('touchstart'), {
      changedTouches: [{ identifier, target: word }],
    });
    Object.defineProperty(event, 'target', { value: word });
    element.dispatchEvent(event);
  };
  const touchEnd = (identifier: number, type = 'touchend') =>
    send(word, type, { changedTouches: [{ identifier }] });
  return { page, element, send, touchStart, touchEnd, stop, isPressed: () => isPressed };
};

test('two fingers on one word release only when both are lifted', () => {
  const { touchStart, touchEnd, isPressed } = setup();
  touchStart(1);
  touchStart(2);
  touchEnd(1);
  assert.equal(isPressed(), true);
  touchEnd(2);
  assert.equal(isPressed(), false);
  touchStart(3);
  assert.equal(isPressed(), true);
  touchEnd(3, 'touchcancel');
  assert.equal(isPressed(), false);
});

test('a cancelled touch pointer does not release, leaving the page does', () => {
  const { page, send, touchStart, isPressed } = setup();
  touchStart(1);
  send(page, 'pointercancel', { pointerType: 'touch' });
  assert.equal(isPressed(), true);
  send(page, 'blur', {});
  assert.equal(isPressed(), false);
});
