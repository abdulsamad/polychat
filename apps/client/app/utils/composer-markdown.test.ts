// Run like compare-slots.test.ts: bundle with esbuild, then `node --test` the output.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getSchema, type JSONContent } from '@tiptap/core';

import { composerKit, composerRules, starRules } from '@/utils/composer-extensions';
import { toMarkdown } from '@/utils/composer-markdown';
import { getPromptName } from '@/utils/prompt-name';
import { formatUserText } from '@/utils/user-formatting';

const schema = getSchema([composerKit]);
const send = (...content: JSONContent[]) =>
  toMarkdown(schema.nodeFromJSON({ type: 'doc', content }));

const link = (href: string) => ({ type: 'link', attrs: { href } });
const t = (text: string, ...marks: (string | ReturnType<typeof link>)[]): JSONContent => ({
  type: 'text',
  text,
  marks: marks.map((mark) => (typeof mark === 'string' ? { type: mark } : mark)),
});
const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });
const br: JSONContent = { type: 'hardBreak' };
const item = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content });

test('plain text goes out as it was typed, never escaped', () => {
  assert.equal(
    send(p(t('2 * 3 * 4 _ # [x](y) `')), p(), p(t('  __init__'))),
    '2 * 3 * 4 _ # [x](y) `\n\n  __init__'
  );
  assert.equal(send(p(t('a'), br, t('b'))), 'a\nb');
});

test('bold, italic, strike and code keep their marks', () => {
  assert.equal(send(p(t('a '), t('b', 'bold'), t(' '), t('c', 'italic'))), 'a **b** *c*');
  assert.equal(send(p(t('gone', 'strike'), t(' '), t('x = 1', 'code'))), '~~gone~~ `x = 1`');
  assert.equal(send(p(t('both', 'bold', 'italic'))), '***both***');
  assert.equal(
    send(p(t('all ', 'bold'), t('of', 'bold', 'italic'), t(' it', 'bold'))),
    '**all *of* it**'
  );
  // Markdown has no underline.
  assert.equal(send(p(t('under', 'underline'))), 'under');
});

test('spaces at the edge of a mark move out of it', () => {
  assert.equal(send(p(t('so '), t(' bold ', 'bold'), t('now'))), 'so  **bold** now');
  assert.equal(send(p(t('a', 'bold'), t(' ', 'bold'), t('b'))), '**a** b');
  assert.equal(send(p(t('  ', 'bold'))), '  ');
});

test('code with backticks gets a longer fence', () => {
  assert.equal(send(p(t('a`b', 'code'))), '``a`b``');
  assert.equal(send(p(t('`a`', 'code'))), '`` `a` ``');
  const code = { type: 'codeBlock', attrs: { language: 'md' }, content: [t('```\nx\n```')] };
  assert.equal(send(code), '````md\n```\nx\n```\n````');
});

test('a link keeps its address, and an address alone stays as typed', () => {
  assert.equal(send(p(t('docs', link('https://a.b/c')))), '[docs](https://a.b/c)');
  assert.equal(send(p(t('https://a.b/c', link('https://a.b/c')))), 'https://a.b/c');
  assert.equal(send(p(t('a.b', link('http://a.b')))), 'a.b');
  assert.equal(send(p(t('b', link('https://a.b')))), '[b](https://a.b)');
});

test('blocks keep what made them', () => {
  assert.equal(
    send({ type: 'heading', attrs: { level: 2 }, content: [t('Plan')] }, p(t('x'))),
    '## Plan\nx'
  );
  assert.equal(
    send({ type: 'codeBlock', attrs: { language: 'python' }, content: [t('if a:\n    b')] }),
    '```python\nif a:\n    b\n```'
  );
  assert.equal(send({ type: 'horizontalRule' }, p(t('x'))), '---\nx');
});

test('lists and quotes nest, and text after them is not part of them', () => {
  const inner = {
    type: 'orderedList',
    attrs: { start: 3 },
    content: [item(p(t('c'))), item(p(t('d')))],
  };
  const list = { type: 'bulletList', content: [item(p(t('a'))), item(p(t('b')), inner)] };
  assert.equal(send(p(t('x')), list, p(t('y'))), 'x\n- a\n- b\n  3. c\n  4. d\n\ny');
  const quote = { type: 'blockquote', content: [p(t('q')), p(), p(t('r'))] };
  assert.equal(send(quote, p(t('y'))), '> q\n>\n> r\n\ny');
});

/** The star rules that typing this sets off. */
const getTyped = (text: string) =>
  Object.keys(starRules).filter((name) => starRules[name].test(text));

test('stars at the words make bold and italic, and nothing else does', () => {
  assert.deepEqual(getTyped('so **very bold**'), ['bold']);
  assert.deepEqual(getTyped('*a*'), ['italic']);
  for (const text of [
    '2 * 3 *',
    '2 ** 3 **',
    '__init__',
    ' _private_',
    'a*b*',
    '** x**',
    '**x*',
    '- ',
    '# ',
    '> ',
    '```js ',
    'count(*), sum(*',
    'f(*args) and g(*',
    '"*.ts", "*',
  ]) {
    assert.deepEqual(getTyped(text), [], text);
  }
});

test('nothing else changes as it is typed or pasted', () => {
  assert.deepEqual(composerRules.enableInputRules, ['bold', 'italic', 'strike', 'code']);
  assert.deepEqual(composerRules.enablePasteRules, ['link']);
});

test('the bubble draws what the message box showed', () => {
  const draw = (...content: JSONContent[]) =>
    formatUserText(send(p(...content))).flatMap((block) =>
      block.type === 'text' ? block.parts.map(({ text, marks }) => [text, ...marks]) : []
    );
  for (const text of [
    '.gitignore',
    '5" pipe',
    '/etc/hosts',
    'C:\\',
    ', and',
    'a\nb',
    'https://a.b/c',
  ]) {
    assert.deepEqual(draw(t('so '), t(text, 'bold'), t(' it is')), [
      ['so '],
      [text, 'bold'],
      [' it is'],
    ]);
  }
  assert.deepEqual(draw(t('and', 'bold'), t('/'), t('or', 'bold')), [
    ['and', 'bold'],
    ['/'],
    ['or', 'bold'],
  ]);
  assert.deepEqual(draw(t('all ', 'bold'), t('of', 'bold', 'italic'), t(' it', 'bold')), [
    ['all ', 'bold'],
    ['of', 'bold', 'italic'],
    [' it', 'bold'],
  ]);
  assert.deepEqual(draw(t('a`b', 'code'), t(' '), t('gone', 'strike')), [
    ['a`b', 'code'],
    [' '],
    ['gone', 'strike'],
  ]);
});

test('a chat is named without the marks', () => {
  assert.equal(getPromptName('## Plan a **weekend** in *Lisbon*'), 'Plan a weekend in Lisbon');
  assert.equal(getPromptName('- Fix `x = 1` and [docs](https://a.b)'), 'Fix x = 1 and docs');
  assert.equal(getPromptName('```python\nprint(1)\n```'), 'print(1)');
  for (const name of [
    'What does __init__ do',
    '2*3*4 = 24',
    'a * b * c',
    'SELECT count(*), sum(*) FROM t',
    'C# or #tag',
    '-5 degrees',
    '**',
    '#',
  ]) {
    assert.equal(getPromptName(name), name);
  }
  assert.equal(getPromptName(' \n '), null);
});
