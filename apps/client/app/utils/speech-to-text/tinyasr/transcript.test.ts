// Run: pnpm test transcript
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createTranscript } from './transcript';

const words = (text: string) => text.split(' ').map((word) => ({ text: word }));

test('unsure words are replaced until they are certain', () => {
  const read = createTranscript();
  assert.equal(read([{ type: 'partial', open: words('Hello. this'), tail: [] }]), 'Hello. this');
  assert.equal(
    read([{ type: 'partial', open: words('Hello, this is'), tail: words('a') }]),
    'Hello, this is a'
  );
  assert.equal(
    read([{ type: 'commit', words: words('Hello, this is a test.') }, { type: 'eou' }]),
    'Hello, this is a test.'
  );
  assert.equal(
    read([{ type: 'partial', open: words('And more'), tail: [] }]),
    'Hello, this is a test. And more'
  );
  assert.equal(read([]), 'Hello, this is a test. And more');
});

test('the whole text may be written again at the end', () => {
  const read = createTranscript();
  read([{ type: 'commit', words: words('one two') }]);
  assert.equal(read([{ type: 'replace', words: words('One. Two.') }]), 'One. Two.');
});

test('languages without spaces get none', () => {
  const read = createTranscript();
  const heard = [{ text: '你' }, { text: '好，', join: true }, { text: '今', join: true }];
  assert.equal(read([{ type: 'commit', words: heard }]), '你好，今');
});
