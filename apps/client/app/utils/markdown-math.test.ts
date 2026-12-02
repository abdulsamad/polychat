// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/markdown-math.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/markdown-math.test.mjs
//   node --test /tmp/markdown-math.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeMath } from './markdown-math';

test('single-dollar math becomes $$ math', () => {
  assert.equal(normalizeMath('Let $x^2 + 1$ be odd.'), 'Let $$x^2 + 1$$ be odd.');
  assert.equal(normalizeMath('$a$ and $b$'), '$$a$$ and $$b$$');
  assert.equal(normalizeMath('Area $\\pi r^2$.'), 'Area $$\\pi r^2$$.');
});

test('prices and other plain dollars stay text', () => {
  for (const text of [
    'It costs $5 and $10 a month.',
    'Plans run $5-$10.',
    'Save $ 5 today $',
    'Only $20.',
    'Escaped \\$5 and \\$6',
    'US$5 per item and $3 shipping',
  ]) {
    assert.equal(normalizeMath(text), text, text);
  }
});

test('LaTeX delimiters become $$ math', () => {
  assert.equal(normalizeMath('So \\( e^{i\\pi} \\) holds.'), 'So $$e^{i\\pi}$$ holds.');
  assert.equal(normalizeMath('Inline \\[x\\] here.'), 'Inline $$x$$ here.');
  // Alone on a line, \[ x \] is a display block.
  assert.equal(normalizeMath('Then:\n\\[ x = 1 \\]\nDone.'), 'Then:\n$$\nx = 1\n$$\nDone.');
  assert.equal(normalizeMath('Then:\n\\[\nx = 1\n\\]\nDone.'), 'Then:\n$$\nx = 1\n$$\nDone.');
  // Inside a list item the indent is kept.
  assert.equal(normalizeMath('1. Step\n   \\[ y \\]'), '1. Step\n   $$\n   y\n   $$');
});

test('existing $$ math is left alone', () => {
  const text = 'Inline $$x$$ and\n$$\n\\int_0^1 x\\,dx\n$$';
  assert.equal(normalizeMath(text), text);
});

test('code keeps its dollars and backslashes', () => {
  assert.equal(normalizeMath('Run `echo $HOME$` now'), 'Run `echo $HOME$` now');
  assert.equal(normalizeMath('Use ``a $b$ `c` ``'), 'Use ``a $b$ `c` ``');

  const fenced = '```bash\necho "$a$"\nprintf "\\(x\\)"\n```\nAfter $y$.';
  assert.equal(normalizeMath(fenced), '```bash\necho "$a$"\nprintf "\\(x\\)"\n```\nAfter $$y$$.');

  // A fence still streaming in protects everything after it.
  const open = 'See $z$:\n~~~js\nconst cost = `$${price}$`;\n';
  assert.equal(normalizeMath(open), 'See $$z$$:\n~~~js\nconst cost = `$${price}$`;\n');

  // A shorter fence does not close a longer one.
  const nested = '````md\n```\n$q$\n````\n$r$';
  assert.equal(normalizeMath(nested), '````md\n```\n$q$\n````\n$$r$$');
});

test('a stray backtick does not hide later paragraphs', () => {
  assert.equal(normalizeMath('it`s here\n\nThen $w$ too.'), 'it`s here\n\nThen $$w$$ too.');
});

test('text without math is returned as is', () => {
  const text = 'Plain text with no math at all.';
  assert.equal(normalizeMath(text), text);
});

test('a line that is only $$ math becomes a display block', () => {
  assert.equal(
    normalizeMath('Sum:\n\n$$\\sum_{i=1}^n i = \\frac{n(n+1)}{2}$$\n\nSo.'),
    'Sum:\n\n$$\n\\sum_{i=1}^n i = \\frac{n(n+1)}{2}\n$$\n\nSo.'
  );
  assert.equal(normalizeMath('1. Step\n   $$ y $$'), '1. Step\n   $$\n   y\n   $$');
  // Two formulas on one line stay inline.
  assert.equal(normalizeMath('$$a$$ and $$b$$'), '$$a$$ and $$b$$');
  // A $$ line opening a multi-line block is left alone.
  assert.equal(normalizeMath('$$\nx\n$$'), '$$\nx\n$$');
});
