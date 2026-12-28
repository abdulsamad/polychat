// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/crop-rect.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/crop-rect.test.mjs
//   node --test /tmp/crop-rect.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FULL_CROP,
  cropToDisplay,
  cropToSource,
  dragCrop,
  fitCropAspect,
  isFullCrop,
  quarterTurns,
  reshapeCrop,
  type CropRect,
} from './crop-rect';

const near = (actual: CropRect, expected: Partial<CropRect>) => {
  for (const [key, value] of Object.entries(expected)) {
    const got = actual[key as keyof CropRect];
    assert.ok(Math.abs(got - value) < 1e-9, `${key}: ${got} != ${value}`);
  }
};

// The top-left quarter of the source image.
const topLeft = { x: 0, y: 0, width: 0.5, height: 0.5 };
const upright = { rotation: 0, flipX: false, flipY: false };

test('turns count in quarter turns, whatever the number of whole turns', () => {
  assert.equal(quarterTurns(0), 0);
  assert.equal(quarterTurns(450), 1);
  assert.equal(quarterTurns(-90), 3);
  assert.equal(quarterTurns(720), 0);
});

test('a crop shows where the turn and flips put that part of the image', () => {
  near(cropToDisplay(topLeft, upright), topLeft);
  // A clockwise turn moves the top-left corner to the top right.
  near(cropToDisplay(topLeft, { ...upright, rotation: 90 }), { x: 0.5, y: 0, width: 0.5 });
  near(cropToDisplay(topLeft, { ...upright, rotation: 180 }), { x: 0.5, y: 0.5 });
  near(cropToDisplay(topLeft, { ...upright, rotation: 270 }), { x: 0, y: 0.5 });
  near(cropToDisplay(topLeft, { ...upright, flipX: true }), { x: 0.5, y: 0 });
  // Flipped first, then turned: the top right goes to the bottom right.
  near(cropToDisplay(topLeft, { rotation: 90, flipX: true, flipY: false }), { x: 0.5, y: 0.5 });
});

test('a crop drawn on the shown image maps back to the same part of the source', () => {
  const rect = { x: 0.1, y: 0.2, width: 0.3, height: 0.4 };
  for (const rotation of [0, 90, 180, 270, 450]) {
    for (const flipX of [false, true]) {
      for (const flipY of [false, true]) {
        const orientation = { rotation, flipX, flipY };
        near(cropToSource(cropToDisplay(rect, orientation), orientation), rect);
      }
    }
  }
});

test('a quarter turn swaps the crop sides', () => {
  const tall = { x: 0, y: 0, width: 0.2, height: 0.8 };
  near(cropToDisplay(tall, { ...upright, rotation: 90 }), { width: 0.8, height: 0.2 });
});

const min = { width: 0.1, height: 0.1 };

test('moving keeps the crop inside the image', () => {
  near(dragCrop(topLeft, 'move', 0.8, -0.3, { min }), { x: 0.5, y: 0, width: 0.5, height: 0.5 });
});

test('an edge moves alone and stops at the image and at the smallest size', () => {
  near(dragCrop(topLeft, 'e', 0.2, 0, { min }), { x: 0, width: 0.7, height: 0.5 });
  near(dragCrop(topLeft, 'e', 2, 0, { min }), { width: 1 });
  near(dragCrop(topLeft, 'w', 0.9, 0, { min }), { x: 0.4, width: 0.1 });
  near(dragCrop(topLeft, 'n', -0.3, -0.3, { min }), { y: 0, height: 0.5 });
});

test('a corner with a locked shape keeps it, anchored at the opposite corner', () => {
  const square = { x: 0.2, y: 0.2, width: 0.4, height: 0.4 };
  const grown = dragCrop(square, 'se', 0.1, 0.05, { min, aspect: 1 });
  near(grown, { x: 0.2, y: 0.2, width: 0.5, height: 0.5 });
  // Pulled past the image, it grows only as far as there is room.
  near(dragCrop(square, 'se', 2, 0, { min, aspect: 1 }), { width: 0.8, height: 0.8 });
  // The north-west corner moves while the south-east stays at 0.6.
  const fromTopLeft = dragCrop(square, 'nw', -0.1, -0.1, { min, aspect: 1 });
  near(fromTopLeft, { x: 0.1, y: 0.1, width: 0.5, height: 0.5 });
});

test('a locked shape shrinks from one side too, by key or a straight drag', () => {
  near(dragCrop(FULL_CROP, 'se', -0.01, 0, { min, aspect: 1 }), { width: 0.99, height: 0.99 });
  near(dragCrop(FULL_CROP, 'se', 0, -0.01, { min, aspect: 1 }), { width: 0.99, height: 0.99 });
  const square = { x: 0.2, y: 0.2, width: 0.5, height: 0.5 };
  near(dragCrop(square, 'se', -0.2, 0, { min, aspect: 1 }), { x: 0.2, width: 0.3, height: 0.3 });
});

test('picking a shape gives its biggest crop, kept on the image', () => {
  near(fitCropAspect(FULL_CROP, 2), { x: 0, y: 0.25, width: 1, height: 0.5 });
  near(fitCropAspect(topLeft, 0.5), { x: 0, y: 0, width: 0.5, height: 1 });
  assert.ok(isFullCrop(fitCropAspect(topLeft, 1)));
});

test('a crop smaller than the smallest side stays inside the image when dragged', () => {
  // As after a turn, which shows the same crop smaller.
  const min = { width: 0.2, height: 0.2 };
  const handles = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'move'] as const;
  for (const rect of [
    { x: 0, y: 0, width: 0.5, height: 0.05 },
    { x: 0.95, y: 0.4, width: 0.05, height: 0.6 },
  ]) {
    for (const handle of handles) {
      for (const aspect of [undefined, 1, 2]) {
        for (const step of [-0.5, -0.01, 0.01, 0.5]) {
          const { x, y, width, height } = dragCrop(rect, handle, step, step, { min, aspect });
          const place = `${handle} ${aspect} ${step}`;
          assert.ok(x >= -1e-9 && y >= -1e-9 && width > 0 && height > 0, place);
          assert.ok(x + width <= 1 + 1e-9 && y + height <= 1 + 1e-9, place);
        }
      }
    }
  }
});

test('a reshaped crop keeps its size and place where they fit', () => {
  const rect = { x: 0.3, y: 0.35, width: 0.4, height: 0.1 };
  near(reshapeCrop(rect, 1), { x: 0.4, y: 0.3, width: 0.2, height: 0.2 });
  near(reshapeCrop(FULL_CROP, 2), { x: 0, y: 0.25, width: 1, height: 0.5 });
  near(reshapeCrop(FULL_CROP, 0.5), { x: 0.25, y: 0, width: 0.5, height: 1 });
});
