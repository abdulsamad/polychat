// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/zoom-view.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/zoom-view.test.mjs
//   node --test /tmp/zoom-view.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampToEdges,
  clampView,
  doubleTapScale,
  fillView,
  fitView,
  lowestZoom,
  rubberband,
  stepZoom,
  wheelZoomFactor,
  zoomAround,
} from './zoom-view';

const viewport = { width: 800, height: 600 };

test('zooming keeps the point under the pointer still', () => {
  const view = { x: 100, y: 50, scale: 1 };
  const point = { x: 300, y: 250 };
  const zoomed = zoomAround(view, 2, point);

  // The content point under the pointer, before and after.
  const before = { x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale };
  const after = { x: (point.x - zoomed.x) / zoomed.scale, y: (point.y - zoomed.y) / zoomed.scale };
  assert.deepEqual(after, before);
  assert.equal(zoomed.scale, 2);
});

test('zoom stays between the limits', () => {
  assert.equal(zoomAround({ x: 0, y: 0, scale: 1 }, 100, { x: 0, y: 0 }).scale, MAX_ZOOM);
  assert.equal(zoomAround({ x: 0, y: 0, scale: 1 }, 0.01, { x: 0, y: 0 }).scale, MIN_ZOOM);
});

test('a big diagram fits inside the padding and is centered; a small one stays at 100%', () => {
  const big = fitView({ width: 1600, height: 400 }, viewport);
  assert.equal(big.scale, (800 - 48) / 1600);
  assert.equal(big.x, 24);
  assert.equal(big.y, (600 - 400 * big.scale) / 2);

  const small = fitView({ width: 200, height: 100 }, viewport);
  assert.deepEqual(small, { scale: 1, x: 300, y: 250 });
});

test('the content can never be dragged fully out of view', () => {
  const content = { width: 400, height: 300 };
  assert.deepEqual(clampView({ x: -5000, y: 5000, scale: 1 }, content, viewport), {
    scale: 1,
    x: 48 - 400,
    y: 600 - 48,
  });
  // Inside the bounds, nothing moves.
  assert.deepEqual(clampView({ x: 10, y: 20, scale: 1 }, content, viewport), {
    scale: 1,
    x: 10,
    y: 20,
  });
});

test('the zoom buttons step through round stops', () => {
  assert.equal(stepZoom(1, 1), 1.25);
  assert.equal(stepZoom(1, -1), 0.75);
  assert.equal(stepZoom(1.1, 1), 1.25);
  assert.equal(stepZoom(1.1, -1), 1);
  assert.equal(stepZoom(MAX_ZOOM, 1), MAX_ZOOM);
  assert.equal(stepZoom(MIN_ZOOM, -1), MIN_ZOOM);
});

test('a mouse wheel notch is capped; a pinch moves in small steps', () => {
  assert.equal(wheelZoomFactor(-1000), Math.exp(0.4));
  assert.equal(wheelZoomFactor(1000), Math.exp(-0.4));
  assert.ok(wheelZoomFactor(-4) > 1 && wheelZoomFactor(-4) < 1.05);
});

test('a diagram wider than 25% allows can still be seen whole', () => {
  const wide = { width: 2202, height: 360 };
  const phone = { width: 466, height: 654 };
  const fitted = fitView(wide, phone);

  assert.equal(fitted.scale, (466 - 48) / 2202);
  assert.equal(fitted.x, 24);
  assert.equal(lowestZoom(wide, phone), fitted.scale);
  assert.equal(lowestZoom({ width: 400, height: 300 }, phone), MIN_ZOOM);
  // Zooming out stops at the fitted scale, and the steps lead back to it.
  assert.equal(zoomAround(fitted, 0.01, { x: 0, y: 0 }, fitted.scale).scale, fitted.scale);
  assert.equal(stepZoom(0.25, -1, fitted.scale), fitted.scale);
  assert.equal(stepZoom(fitted.scale, 1, fitted.scale), 0.25);
});

test('fill covers the viewport, centered, cropping the overflowing sides', () => {
  const wide = fillView({ width: 1600, height: 400 }, viewport);
  assert.equal(wide.scale, 1.5);
  assert.equal(wide.y, 0);
  assert.equal(wide.x, (800 - 1600 * 1.5) / 2);

  // A small image is scaled up past its own size to fill.
  const small = fillView({ width: 200, height: 100 }, viewport);
  assert.deepEqual(small, { scale: 6, x: -200, y: 0 });
});

test('a double tap goes to actual size, or twice the fitted size when that is near it', () => {
  assert.equal(doubleTapScale(0.3), 1);
  assert.equal(doubleTapScale(0.9), 1.8);
  assert.equal(doubleTapScale(1), 2);
  assert.equal(doubleTapScale(6), MAX_ZOOM);
});

test('a photo smaller than its area stays centered in it, however it is pushed', () => {
  const photo = { width: 400, height: 300 };
  const area = { x: 0, y: 0, width: 800, height: 540 };
  assert.deepEqual(clampToEdges({ x: -300, y: 400, scale: 1 }, photo, viewport, area), {
    scale: 1,
    x: 200,
    y: 120,
  });
});

test('a zoomed photo can be moved only until an edge meets the viewport', () => {
  const photo = { width: 1000, height: 1000 };
  assert.deepEqual(clampToEdges({ x: 50, y: -900, scale: 1 }, photo, viewport), {
    scale: 1,
    x: 0,
    y: 600 - 1000,
  });
  assert.deepEqual(clampToEdges({ x: -100, y: -200, scale: 1 }, photo, viewport), {
    scale: 1,
    x: -100,
    y: -200,
  });
});

test('between the area and the viewport, a photo stays inside the viewport', () => {
  // 560 tall: taller than the 540 area, shorter than the 600 viewport.
  const photo = { width: 400, height: 560 };
  const area = { x: 0, y: 0, width: 800, height: 540 };
  assert.equal(clampToEdges({ x: 0, y: 100, scale: 1 }, photo, viewport, area).y, 40);
  assert.equal(clampToEdges({ x: 0, y: -10, scale: 1 }, photo, viewport, area).y, 0);
});

test('pulling past an edge gives less and less, and never as much as the pull', () => {
  assert.equal(rubberband(0, 800), 0);
  const small = rubberband(40, 800);
  const big = rubberband(400, 800);
  assert.ok(small > 0 && small < 40);
  assert.ok(big > small && big < 400);
  assert.equal(rubberband(-40, 800), -small);
});

test('an area below a top inset centers the photo inside it', () => {
  const area = { x: 0, y: 60, width: 800, height: 480 };
  const photo = { width: 400, height: 300 };
  assert.equal(clampToEdges({ x: 0, y: 0, scale: 1 }, photo, viewport, area).y, 150);
});
