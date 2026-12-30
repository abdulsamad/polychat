// Run with `pnpm test starter-tasks`.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getStarterTasks, getTaskAccept, getTaskInsert, isTaskFile } from './starter-tasks';

const all = getTaskAccept(() => true);
const none = getTaskAccept(() => false);
const texts = [...getStarterTasks(all), ...getStarterTasks(none)].map(({ text }) => text);

test('the file picker offers only what the model reads', () => {
  assert.match(all.document, /application\/pdf,\.pdf/);
  assert.match(all.data, /\.csv.*\.xls,/);
  assert.deepEqual(none, { document: '', data: '' });
  const office = getTaskAccept((type) => type.includes('officedocument.wordprocessing'));
  assert.match(office.document, /\.docx/);
  assert.doesNotMatch(office.document, /pdf|\.txt|\.md/);
  assert.equal(office.data, '');
});

test('a task whose file the model cannot read asks for text instead', () => {
  const show = (tasks: ReturnType<typeof getStarterTasks>) =>
    tasks.map(({ id, file }) => [id, file]);
  assert.deepEqual(show(getStarterTasks(all)), [
    ['summarize', 'document'],
    ['python', undefined],
    ['chart', 'data'],
    ['write', undefined],
  ]);
  assert.deepEqual(show(getStarterTasks({ ...all, data: '' }))[2], ['chart', undefined]);
  assert.ok(getStarterTasks(none).every(({ file, line }) => !file && !/file/i.test(line)));
});

test('the start of a message ends where the person goes on, and a message for a file is whole', () => {
  for (const { file, text } of [...getStarterTasks(all), ...getStarterTasks(none)]) {
    assert.match(text, file ? /\.$/ : /\S $/);
    // It is compared with what the composer holds, where these would be written as entities.
    assert.doesNotMatch(text, /[<>&'"`]/);
  }
});

test('a text goes after what the person wrote', () => {
  const draft = '<p class="paragraph">Keep <strong>this</strong></p>';
  for (const text of texts) {
    assert.deepEqual(getTaskInsert(draft, text), {
      html: `<p></p><p>${text}</p>`,
      isAfter: true,
    });
  }
  const begun = `<p class="paragraph">${texts[0]} And more</p>`;
  assert.equal(getTaskInsert(begun, texts[1])?.isAfter, true);
});

test('a text that is there already is not added again', () => {
  for (const text of texts) {
    assert.equal(getTaskInsert(`<p class="paragraph">${text}</p>`, text), undefined);
    assert.equal(getTaskInsert(`<p>Mine</p><p></p><p>${text}and more</p>`, text), undefined);
  }
});

test('a text nobody changed makes room for another', () => {
  for (const text of texts) {
    const alone = { html: `<p>${text}</p>`, isAfter: false };
    assert.deepEqual(getTaskInsert('', text), alone);
    assert.deepEqual(getTaskInsert('<p class="paragraph"></p>', text), alone);
    for (const other of texts.filter((other) => other !== text)) {
      assert.deepEqual(getTaskInsert(`<p class="paragraph">${other}</p>`, text), alone);
    }
  }
});

test('a file already attached is known by its type', () => {
  assert.ok(isTaskFile('data', { mediaType: 'text/csv' }));
  assert.ok(!isTaskFile('document', { mediaType: 'text/csv' }));
  assert.ok(!isTaskFile('document', { mediaType: 'image/png' }));
});
