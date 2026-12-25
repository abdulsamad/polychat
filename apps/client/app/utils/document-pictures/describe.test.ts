// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { describePictures } from './describe';

const file = { name: 'deck.pptx', pictures: 3, sent: 3, isWhole: true };
const own = { count: 1, seeing: 1, areFree: false };
const free = { count: 1, seeing: 0, areFree: true };
const say = (more: object, readers: Parameters<typeof describePictures>[1] = own, room = 20) =>
  describePictures([{ ...file, ...more }], readers, room);

test('people are told what the model they picked will see', () => {
  assert.equal(say({}), 'This model will see the 3 pictures in deck.pptx.');
  assert.equal(say({ pictures: 1, sent: 1 }), 'This model will see the picture in deck.pptx.');
  assert.equal(say({ sent: 2 }), 'This model will see 2 of the 3 pictures in deck.pptx.');
  assert.equal(
    say({ pictures: 34, sent: 34 }),
    'This model will see the 20 largest of the 34 pictures in deck.pptx.'
  );
  assert.match(say({ sent: 0 })!, /^This model won't get the 3 pictures in deck\.pptx: they are/);
  assert.match(say({}, own, 0)!, /^There is no room for the 3 pictures/);
  assert.equal(say({ pictures: 0, sent: 0 }), undefined);
  assert.equal(say({}, { ...own, seeing: 0 }), "This model can't see the 3 pictures in deck.pptx.");
  assert.equal(
    say({}, { count: 4, seeing: 2, areFree: false }),
    '2 of these 4 models will see the 3 pictures in deck.pptx.'
  );
  assert.equal(
    describePictures([file, { ...file, name: 'b.docx' }], { ...own, count: 2, seeing: 2 }, 20),
    'These models will see the 6 pictures in your files.'
  );
});

test('a file that is read in part gives no count of all its pictures', () => {
  const long = { isWhole: false };
  assert.equal(say(long), 'This model will see 3 pictures from the start of deck.pptx.');
  assert.equal(
    describePictures(
      [
        { ...file, ...long },
        { ...file, sent: 7 },
      ],
      own,
      20
    ),
    'This model will see 10 pictures from your files. Long files are read only in part.'
  );
  assert.equal(say(long, { ...own, seeing: 0 }), "This model can't see the pictures in deck.pptx.");
  assert.equal(
    say({ ...long, pictures: 1, sent: 1 }, free),
    "Free models can't see the pictures in deck.pptx. To have them seen, use your own key."
  );
  for (const [sent, room] of [
    [0, 20],
    [3, 0],
  ]) {
    assert.doesNotMatch(say({ ...long, sent }, own, room)!, /\d/);
  }
});

test('the advice to use an own key stands in one line only', () => {
  assert.equal(
    say({}, free),
    "Free models can't see the 3 pictures in deck.pptx. To have them seen, use your own key."
  );
  assert.equal(
    say({}, { ...free, isAdviceGiven: true }),
    "Free models can't see the 3 pictures in deck.pptx."
  );
});
