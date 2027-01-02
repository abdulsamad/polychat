import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  findReadingPlace,
  getActiveSlide,
  getPlaceOffset,
  getRowStep,
  noteSlide,
  openViews,
  ownsSideArrows,
} from './compare-viewer';

interface FakeElement {
  tagName: string;
  scrollWidth: number;
  clientWidth: number;
  overflowX: string;
  parentElement: FakeElement | null;
  isContentEditable?: boolean;
  getAttribute: (name: string) => string | null;
}

const element = (
  parentElement: FakeElement | null,
  {
    tagName = 'DIV',
    isWide = false,
    overflowX = 'visible',
    isContentEditable,
    ...attributes
  }: {
    tagName?: string;
    isWide?: boolean;
    overflowX?: string;
    isContentEditable?: boolean;
    [attribute: string]: string | boolean | undefined;
  } = {}
): FakeElement => ({
  tagName,
  parentElement,
  overflowX,
  isContentEditable,
  clientWidth: 100,
  scrollWidth: isWide ? 400 : 100,
  getAttribute: (name) => (name in attributes ? String(attributes[name]) : null),
});

const page = element(null);
const view = element(page);
const slides = element(view, { isWide: true, overflowX: 'auto', 'data-slides': '' });
const slide = element(slides);
const owns = (target: FakeElement) => ownsSideArrows(target, view, ({ overflowX }) => overflowX);

test('the arrows change the answer from the view, a slide or a button in it', () => {
  assert.equal(owns(view), false);
  assert.equal(owns(slides), false);
  assert.equal(owns(slide), false);
  assert.equal(owns(element(slide, { tagName: 'BUTTON' })), false);
});

test('a wide table or code keeps them, for what is in it too', () => {
  const table = element(slide, { isWide: true, overflowX: 'auto' });
  assert.equal(owns(table), true);
  assert.equal(owns(element(table, { tagName: 'A' })), true);
  // Nothing to scroll, or no way to.
  assert.equal(owns(element(slide, { overflowX: 'auto' })), false);
  assert.equal(owns(element(slide, { isWide: true, overflowX: 'hidden' })), false);
});

test('fields and controls that use them keep them', () => {
  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT', 'VIDEO', 'AUDIO']) {
    assert.equal(owns(element(slide, { tagName })), true, tagName);
  }
  for (const role of ['slider', 'tab', 'textbox', 'grid']) {
    assert.equal(owns(element(element(slide, { role }))), true, role);
  }
  assert.equal(owns(element(slide, { isContentEditable: true })), true);
});

test('a popover opened from the view keeps them', () => {
  assert.equal(owns(element(element(page), { tagName: 'BUTTON' })), true);
});

test('an answer is drawn once it is near, and stays drawn', () => {
  const start = openViews('a');
  const near = noteSlide(start, 'b', { isNear: true });
  assert.deepEqual([...near.opened], ['a', 'b']);
  assert.deepEqual([...near.visible], ['a']);
  const moved = noteSlide(noteSlide(near, 'b', { isVisible: true }), 'a', { isVisible: false });
  assert.deepEqual([...moved.opened], ['a', 'b']);
  assert.deepEqual([...moved.visible], ['b']);
  assert.deepEqual([...noteSlide(moved, 'a', { isNear: false }).opened], ['a', 'b']);
  assert.deepEqual([...start.opened], ['a']);
});

test('one that is seen before it was near is drawn too', () => {
  assert.ok(noteSlide(openViews('a'), 'h', { isVisible: true }).opened.has('h'));
});

test('news that changes nothing renders nothing', () => {
  const views = openViews('a');
  assert.equal(noteSlide(views, 'a', { isNear: true, isVisible: true }), views);
  assert.equal(noteSlide(views, 'b', { isNear: false }), views);
  assert.equal(noteSlide(views, 'b', { isVisible: false }), views);
});

test('the reading place survives text that wraps at another width', () => {
  const narrow = [
    { top: -900, height: 800 },
    { top: -100, height: 400 },
    { top: 300, height: 200 },
  ];
  const place = findReadingPlace(narrow, 0);
  assert.deepEqual(place, { index: 1, share: 0.25 });
  const wide = [
    { top: -700, height: 400 },
    { top: -300, height: 200 },
    { top: -100, height: 100 },
  ];
  assert.equal(getPlaceOffset(wide, 0, place!), -250);
});

test('a place in the gap between two blocks is the start of the next one', () => {
  const blocks = [
    { top: 0, height: 90 },
    { top: 110, height: 50 },
  ];
  assert.deepEqual(findReadingPlace(blocks, 100), { index: 1, share: 0 });
});

test('past the last block, or with a block that has gone, nothing moves', () => {
  assert.equal(findReadingPlace([{ top: 0, height: 10 }], 50), undefined);
  assert.equal(getPlaceOffset([], 0, { index: 2, share: 0.5 }), 0);
});

test('the current answer stays current while it is on screen, and then the nearest one is', () => {
  assert.equal(getActiveSlide(1, new Set([0, 1])), 1);
  assert.equal(getActiveSlide(0, new Set([2, 3])), 2);
  assert.equal(getActiveSlide(5, new Set([2, 3])), 3);
  assert.equal(getActiveSlide(2, new Set()), 2);
});

test('the answers a scroll passes on its way do not become current', () => {
  assert.equal(getActiveSlide(4, new Set([1]), 4), 4);
  assert.equal(getActiveSlide(1, new Set([3, 4]), 4), 4);
});

test('previous and next move the row by one answer, and stop at its ends', () => {
  assert.equal(getRowStep(new Set([0, 1]), 1, 5), 1);
  assert.equal(getRowStep(new Set([2, 3]), 1, 5), 3);
  assert.equal(getRowStep(new Set([3, 4]), 1, 5), undefined);
  assert.equal(getRowStep(new Set([3, 4]), -1, 5), 2);
  assert.equal(getRowStep(new Set([0, 1]), -1, 5), undefined);
});
