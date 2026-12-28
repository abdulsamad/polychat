import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cropToDisplay } from './crop-rect';
import { NO_EDITS, adjustPixels, flipAsShown, isEdited, nearestTurn } from './picture-edits';

const turned = (rotation: number) => ({ ...NO_EDITS, rotation });

test('a picture back as it was is not edited, however it got there', () => {
  assert.equal(isEdited(NO_EDITS), false);
  assert.equal(isEdited(turned(360)), false);
  assert.equal(isEdited({ ...turned(180), flipX: true, flipY: true }), false);
  assert.equal(isEdited(turned(90)), true);
  assert.equal(isEdited({ ...NO_EDITS, flipX: true }), true);
  assert.equal(isEdited({ ...turned(180), flipX: true }), true);
  assert.equal(isEdited({ ...NO_EDITS, contrast: 90 }), true);
  assert.equal(isEdited({ ...NO_EDITS, crop: { x: 0, y: 0, width: 0.5, height: 1 } }), true);
});

test('a flip mirrors left to right as shown, whatever the turn', () => {
  const crop = { x: 0.1, y: 0.2, width: 0.3, height: 0.4 };
  for (const rotation of [0, 90, 180, 270, 450]) {
    const before = cropToDisplay(crop, turned(rotation));
    const after = cropToDisplay(crop, flipAsShown(turned(rotation)));
    assert.ok(Math.abs(after.x - (1 - before.x - before.width)) < 1e-9, `x at ${rotation}`);
    assert.ok(Math.abs(after.y - before.y) < 1e-9, `y at ${rotation}`);
  }
});

test('turning back goes the short way round', () => {
  assert.equal(nearestTurn(270, 0), 360);
  assert.equal(nearestTurn(90, 0), 0);
  assert.equal(nearestTurn(810, 90), 810);
});

test('brightness, then contrast, change the colors and leave the see-through parts', () => {
  const adjust = (edits: { brightness: number; contrast: number }) => {
    const pixels = Uint8ClampedArray.from([200, 100, 0, 77]);
    adjustPixels(pixels, edits);
    return [...pixels];
  };
  assert.deepEqual(adjust({ brightness: 100, contrast: 100 }), [200, 100, 0, 77]);
  assert.deepEqual(adjust({ brightness: 50, contrast: 100 }), [100, 50, 0, 77]);
  // Brightness stops at white before contrast pulls it back.
  assert.deepEqual(adjust({ brightness: 150, contrast: 50 }), [191, 139, 64, 77]);
});
