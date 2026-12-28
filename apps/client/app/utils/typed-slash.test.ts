// Run like compare-slots.test.ts: bundle with esbuild, then `node --test` the output.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Schema } from '@tiptap/pm/model';
import { EditorState, type Transaction } from '@tiptap/pm/state';

import { isSlashTyped, readFirstLine } from '@/utils/typed-slash';

const schema = new Schema({
  nodes: {
    doc: { content: '(paragraph | heading)+' },
    paragraph: { content: '(text | hardBreak)*' },
    heading: { content: 'text*' },
    text: {},
    hardBreak: { inline: true, leafText: () => '\n' },
  },
});

/** A message as it is edited, and whether its slash counts as typed. */
const compose = () => {
  let state = EditorState.create({ schema });
  let isTyped = false;
  const change = (edit: (transaction: Transaction) => Transaction) => {
    const transaction = edit(state.tr);
    isTyped = isSlashTyped(isTyped, transaction);
    state = state.apply(transaction);
  };
  const end = () => state.doc.content.size - 1;
  const message = {
    type: (text: string) => {
      for (const letter of text) change((tr) => tr.insertText(letter, end()));
      return message;
    },
    paste: (text: string, from = end(), to = from) => {
      change((tr) =>
        tr.insertText(text, from, to).setMeta('paste', true).setMeta('uiEvent', 'paste')
      );
      return message;
    },
    /** Text from the app, such as a draft. */
    put: (text: string) => {
      change((tr) => tr.insertText(text, 1, end()).setMeta('preventUpdate', true));
      return message;
    },
    replace: (text: string, from: number, to: number) => {
      change((tr) => tr.insertText(text, from, to));
      return message;
    },
    remove: (from: number, to: number) => {
      change((tr) => tr.delete(from, to));
      return message;
    },
    /** Makes the block a heading, or a paragraph again. */
    setBlock: (type: 'heading' | 'paragraph') => {
      change((tr) => tr.setBlockType(1, end(), schema.nodes[type]));
      return message;
    },
    isTyped: () => isTyped,
  };
  return message;
};

test('a slash typed first counts, for as long as it is there', () => {
  assert.equal(compose().type('/').isTyped(), true);
  assert.equal(compose().type('/model son').isTyped(), true);
  assert.equal(compose().type('/model son').remove(8, 11).isTyped(), true);
  assert.equal(compose().type('/').remove(1, 2).isTyped(), false);
  assert.equal(compose().type('see /model').isTyped(), false);
});

test('one that was pasted or put there does not, and typing on does not change that', () => {
  assert.equal(compose().paste('/model opus').isTyped(), false);
  assert.equal(compose().paste('/model').type(' opus').isTyped(), false);
  assert.equal(compose().put('/model').type(' opus').isTyped(), false);
  // Pasted over what was typed, as with everything selected.
  assert.equal(compose().type('/foo').paste('/model opus', 1, 5).isTyped(), false);
  // Pasted after it, the command is still the one typed.
  assert.equal(compose().type('/model ').paste('opus').isTyped(), true);
});

test('a change of block type types nothing', () => {
  const pasted = compose().paste('/search cats').setBlock('heading').setBlock('paragraph');
  assert.equal(pasted.isTyped(), false);
});

test('one left at the start as the text before it goes does not', () => {
  assert.equal(compose().type('see /model haiku').remove(1, 5).isTyped(), false);
  assert.equal(compose().paste('see /model opus').remove(1, 5).isTyped(), false);
  // As when a command has run and leaves its message.
  assert.equal(compose().type('/search /model opus').remove(1, 9).isTyped(), false);
});

test('typed over a selection, it counts, however the editor reads the change', () => {
  assert.equal(compose().put('/mo').replace('/', 1, 4).isTyped(), true);
  assert.equal(compose().put('/mo').remove(2, 4).isTyped(), true);
  assert.equal(compose().put('/mo').remove(2, 4).type('model').isTyped(), true);
});

test('the first line ends at a line break', () => {
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [
      schema.text('/search'),
      schema.node('hardBreak'),
      schema.text('latest'),
    ]),
  ]);
  assert.deepEqual(readFirstLine(doc), { line: '/search', isWhole: false });
});
