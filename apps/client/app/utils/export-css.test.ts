// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/export-css.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/export-css.test.mjs
//   node --test /tmp/export-css.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prismThemeCss, pruneCss, selectorClasses, type CssRuleLike } from './export-css';

const style = (selectorText: string, body = 'color:red'): CssRuleLike => ({
  selectorText,
  cssText: `${selectorText}{${body}}`,
});
const group = (header: string, cssRules: CssRuleLike[]): CssRuleLike => ({
  cssText: `${header}{...}`,
  cssRules,
});

test('class names are read unescaped, hex escapes included', () => {
  assert.deepEqual(selectorClasses('.sm\\:px-4'), ['sm:px-4']);
  assert.deepEqual(selectorClasses('.space-y-1\\.5>:not(:last-child)'), ['space-y-1.5']);
  assert.deepEqual(selectorClasses('.\\32xl\\:flex'), ['2xl:flex']);
  assert.deepEqual(selectorClasses('.group-open\\:rotate-180:is(:where(.group)[open] *)'), [
    'group-open:rotate-180',
    'group',
  ]);
});

test('keeps rules for used classes and element rules, drops the rest', () => {
  const css = pruneCss(
    [style('.px-3'), style('.unused'), style('body', 'margin:0'), style('.px-3.unused')],
    { classes: new Set(['px-3']) }
  );
  assert.equal(css, '.px-3{color:red}body{margin:0}');
});

test('keeps only the used selectors of a list', () => {
  assert.equal(pruneCss([style('.a, .b')], { classes: new Set(['b']) }), '.b{color:red}');
});

test('dark tokens and dark variants follow the reader system setting', () => {
  const used = { classes: new Set(['dark:hidden']) };
  assert.equal(
    pruneCss([style('.dark', '--background:0 0% 0%')], used),
    '@media screen and (prefers-color-scheme: dark){:root{--background:0 0% 0%}}'
  );
  assert.equal(
    pruneCss([style('.dark\\:hidden:is(.dark *)', 'display:none')], used),
    '@media screen and (prefers-color-scheme: dark){.dark\\:hidden{display:none}}'
  );
});

test('grouping rules keep their used children, and empty ones go', () => {
  const rules = [
    group('@layer utilities', [
      group('@media (hover: hover)', [style('.hover\\:x:hover'), style('.nope:hover')]),
      group('@media (width >= 40rem)', [style('.nope')]),
    ]),
    { cssText: '@keyframes spin{from{}to{}}', cssRules: [{ cssText: 'from{}' }] },
    { cssText: '@font-face{font-family:Inter}' },
    { cssText: '@property --tw-x{syntax:"*";inherits:false}' },
  ];
  assert.equal(
    pruneCss(rules, { classes: new Set(['hover:x']) }),
    '@layer utilities{@media (hover: hover){.hover\\:x:hover{color:red}}}' +
      '@property --tw-x{syntax:"*";inherits:false}'
  );
});

test('a Prism theme becomes token class rules in a scope', () => {
  const css = prismThemeCss(
    {
      'code[class*="language-"]': { color: 'black' },
      keyword: { color: 'purple', fontStyle: 'italic' },
      'attr-value > .token.punctuation': { color: 'gray' },
      '.language-css .token.selector': { color: 'red' },
      'div.code-toolbar > .toolbar': { color: 'blue' },
    },
    '.scope'
  );
  assert.equal(
    css,
    '.scope .token.keyword{color:purple;font-style:italic}' +
      '.scope .token.attr-value > .token.punctuation{color:gray}' +
      '.scope .language-css .token.selector{color:red}'
  );
});

test('a rule without classes stays only if it matches the page', () => {
  const page = {
    classes: new Set<string>(),
    matches: (selector: string) => ['body', 'html'].includes(selector),
  };
  assert.equal(
    pruneCss(
      [
        style('body'),
        style('[data-sonner-toaster]'),
        style('html:hover'),
        style('::backdrop'),
        style('body, [data-x]'),
      ],
      page
    ),
    'body{color:red}html:hover{color:red}::backdrop{color:red}body{color:red}'
  );
});
