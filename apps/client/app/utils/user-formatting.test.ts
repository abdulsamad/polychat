// Bundle with esbuild, then run node's test runner:
//   esbuild apps/client/app/utils/user-formatting.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/user-formatting.test.mjs
//   node --test /tmp/user-formatting.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatUserText } from '@/utils/user-formatting';

const tags = { bold: 'b', italic: 'i', strike: 's', code: 'c' };
/** The message as tags, with links in angle brackets, to read the cases at a glance. */
const show = (message: string) =>
  formatUserText(message)
    .map((block) =>
      block.type === 'code'
        ? `[${block.language}|${block.code}]`
        : block.parts
            .map(({ text, marks, href }) =>
              marks.reduceRight(
                (inner, mark) => `{${tags[mark]} ${inner}}`,
                href ? `<${text}>` : text
              )
            )
            .join('')
    )
    .join('');
const same = (message: string) => assert.equal(show(message), message);

test('what the composer formats is shown formatted', () => {
  assert.equal(show('**two stars** and `code` here'), '{b two stars} and {c code} here');
  assert.equal(show('*one*, ~~gone~~.'), '{i one}, {s gone}.');
  assert.equal(show('***both***'), '{b {i both}}');
  assert.equal(show('**a *b* c**'), '{b a }{b {i b}}{b  c}');
  assert.equal(show('***a* b**'), '{b {i a}}{b  b}');
  assert.equal(show('***a** b*'), '{b {i a}}{i  b}');
  assert.equal(show('*a **b***'), '{i a }{b {i b}}');
  assert.equal(show('**see `x` now**'), '{b see }{b {c x}}{b  now}');
  assert.equal(
    show('**Hello.** (**yes**) "**no**" (*maybe*) **great :)**'),
    '{b Hello.} ({b yes}) "{b no}" ({i maybe}) {b great :)}'
  );
  assert.equal(show('**and**/**or** both'), '{b and}/{b or} both');
  assert.equal(show('It was *really* bad -- see --help'), 'It was {i really} bad -- see --help');
  assert.equal(show('**over\ntwo lines**'), '{b over\ntwo lines}');
  assert.equal(show('- **two** eggs'), '- {b two} eggs');
});

test('sums, names, patterns and code keep their characters', () => {
  [
    '2 * 3 * 4 and a*b*c',
    '2**3**4 and 5* or *6',
    'what does __init__ do in _private_ code',
    'def f(a, *args, **kwargs):\n    return a ** 2',
    'print(*rows, sep="*")',
    'src/**/*.ts and *.js or lib/*',
    '/* a comment */ /** doc **/ /*x*/',
    'count(*) and sum(*)',
    '.*foo.*',
    'find . -name *test* -o -name *spec*',
    'ls --ignore *.md *old*',
    'cp *old* backup',
    '$ git add *test*',
    'glob("*test*") or LIKE \'*x*\'',
    '# -*- coding: utf-8 -*-',
    '*a*/*b*',
    '**/tests/** and /**doc**/',
    '(*p)->x + (*q)->y',
    '{**a,**b}',
    '~5 to ~6, ~~~x~~~',
    '\\*not this\\*',
    '****',
    '* milk\n* eggs',
    '# Title\n> quote\n---\n1. one\n- [ ] two',
    '[text](address) <b>no</b> &amp;',
    '  two  spaces\n\n\n  and lines',
  ].forEach(same);
});

test('a mark without its other half stays, also over an empty line', () => {
  ['**a', 'a**', '**a*', '*a **b', '**a\n\nb**', '`a', '`a\nb`', '~~a', '** a **'].forEach(same);
  assert.equal(show('*a **b*'), '{i a **b}');
  assert.equal(show('**a *b**'), '{b a *b}');
});

test('nothing inside code is formatted', () => {
  assert.equal(show('`**a**` **b**'), '{c **a**} {b b}');
  assert.equal(show('**a `b** c`'), '**a {c b** c}');
  assert.equal(show('`` a`b `` and `` ` ``'), '{c a`b} and {c `}');
  assert.equal(show('`https://a.b/c`'), '{c https://a.b/c}');
});

test('links stay whole, and can be inside a mark', () => {
  assert.equal(show('see https://a.b/c now'), 'see <https://a.b/c> now');
  assert.equal(show('**https://a.b/c**'), '{b <https://a.b/c>}');
  assert.equal(show('**see https://a.b/c** now'), '{b see }{b <https://a.b/c>} now');
  assert.equal(show('https://a.b/*x*/y'), '<https://a.b/*x*/y>');
});

test('scripts without spaces can have a mark between letters', () => {
  assert.equal(show('这是**重点**内容'), '这是{b 重点}内容');
  assert.equal(show('**단어**는'), '{b 단어}는');
});

test('a closed code block is one, and its text is left alone', () => {
  assert.equal(
    show('Fix this:\n\n```python\nif a:\n    b = `x` ** 2\n\n    c\n```\n\nthanks **a lot**'),
    'Fix this:[python|if a:\n    b = `x` ** 2\n\n    c]thanks {b a lot}'
  );
  assert.equal(show('```\na\n```'), '[text|a]');
  assert.equal(show('````md\n```js\n1\n```\n````'), '[md|```js\n1\n```]');
  assert.equal(show('~~~\na\n~~~'), '[text|a]');
  same('```js\nnever closed');
  assert.equal(show('```js\na\n```\n```\nnot closed'), '[js|a]```\nnot closed');
});

test('text on the line of a fence stays in view', () => {
  assert.equal(show('```const a = 1;\nconst b = 2;\n```'), '[text|const a = 1;\nconst b = 2;]');
  assert.equal(show('```js {1,3}\nx\n```'), '[text|js {1,3}\nx]');
  assert.equal(show('~~~ here is my long note\nx\n~~~'), '[text| here is my long note\nx]');
});

test('Windows line ends are line ends', () => {
  assert.equal(show('**a\r\n\r\nb**'), '**a\n\nb**');
  assert.equal(show('```js\r\na\r\nb\r\n```'), '[js|a\nb]');
});

test('only marks ever leave the text, whatever it is', () => {
  const pieces = [
    '*',
    '**',
    '***',
    '`',
    '``',
    '~~',
    ' ',
    '\n',
    'a',
    'b.',
    '"',
    '/',
    '(',
    ')',
    '\\',
    '重',
    '-',
    '_',
    'https://a.b/c',
    '\n\n',
  ];
  let seed = 7;
  const next = () => (seed = (seed * 48271) % 2147483647);
  const strip = (text: string) => text.replace(/[*`~ ]/g, '');
  for (let round = 0; round < 20_000; round += 1) {
    const text = Array.from(
      { length: 1 + (next() % 14) },
      () => pieces[next() % pieces.length]
    ).join('');
    const shown = formatUserText(text)
      .map((block) =>
        block.type === 'text' ? block.parts.map((part) => part.text).join('') : '```'
      )
      .join('');
    if (!/^ {0,3}```/m.test(text)) assert.equal(strip(shown), strip(text), JSON.stringify(text));
  }
});

test('a command keeps its patterns, and the lines around it their marks', () => {
  assert.equal(
    show('run *this*:\nls -la *test*\n**now** - *ok*'),
    'run {i this}:\nls -la *test*\n{b now} - {i ok}'
  );
});

test('a code block has the name it was given', () => {
  const [block] = formatUserText('```js title="app.js"\n1\n```');
  assert.deepEqual(block, { type: 'code', code: '1', language: 'js', filename: 'app.js' });
});

test('an empty message is one empty text', () => {
  assert.deepEqual(formatUserText(''), [{ type: 'text', parts: [] }]);
});

test('long text made to be slow is not', () => {
  const started = performance.now();
  for (const piece of [
    '*a ',
    'a* ',
    '**a *b ',
    '*a* ',
    '` ',
    '~~a ',
    '```\n',
    '*a **b* ',
    '"*a" ',
    '***a ',
  ]) {
    formatUserText(piece.repeat(40_000));
  }
  for (const end of [')', '**', ')]}', '.)']) formatUserText(`https://a.b/${end.repeat(40_000)}`);
  // Under a second here; what this guards against takes minutes.
  assert.ok(performance.now() - started < 5_000);
});
