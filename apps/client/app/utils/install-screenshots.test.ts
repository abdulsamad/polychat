import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { POLYCHAT_INSTALL_DESCRIPTION } from 'utils';

import { installScreenshots } from './install-screenshots';

/** Width and height of a lossy WebP file, from its first frame. */
const readSize = (file: Buffer) => {
  const start = file.indexOf('VP8 ');
  assert.ok(file.toString('latin1', 8, 12) === 'WEBP' && start > 0);
  return [file.readUInt16LE(start + 14) & 0x3fff, file.readUInt16LE(start + 16) & 0x3fff];
};

test('the install dialog can show every screenshot', () => {
  for (const { src, sizes } of installScreenshots) {
    const file = readFileSync(`apps/client/public${src}`);
    const [width, height] = readSize(file);
    assert.equal(`${width}x${height}`, sizes, src);
    // Chrome's own limits.
    assert.ok(Math.min(width, height) >= 320 && Math.max(width, height) <= 3840, src);
    assert.ok(Math.max(width, height) <= 2.3 * Math.min(width, height), src);
    // Browsers may download them before anyone asks to install.
    assert.ok(file.length < 500_000, `${src} is ${file.length} bytes`);
  }
});

test('phones get their own screenshots first', () => {
  const forms = installScreenshots.map(({ form_factor }) => form_factor);
  assert.ok(forms.lastIndexOf('narrow') < forms.indexOf('wide'));
});

test('the install description is not cut off', () => {
  assert.ok(POLYCHAT_INSTALL_DESCRIPTION.length <= 300);
});
