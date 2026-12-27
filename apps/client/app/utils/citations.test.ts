// Run like compare-slots.test.ts, plus a require shim because react-dom/server is CommonJS:
//   esbuild apps/client/app/utils/citations.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' \
//     "--banner:js=import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" \
//     --outfile=/tmp/citations.test.mjs
//   node --test /tmp/citations.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import type { ChatCitation } from 'utils';
import { placeCitationMarks, remarkCitations, type CitationTarget } from './citations';

const A = 'https://a.example/page';
const B = 'https://b.example/post';
const numberOf = new Map([
  [A, 1],
  [B, 2],
]);
const targets = new Map<number, CitationTarget>([
  [1, { href: A, label: 'Page A', host: 'a.example' }],
  [2, { href: B, label: 'Post B' }],
  [3, { source: { mark: 'S1', title: 'https://evil.example' } }],
]);

/** The marks as readable [n], to compare placements. */
const readable = (text: string) => text.replace(/\uE000(\d+)\uE001/g, '[$1]');

const cite = (url: string, text: string, cited: string, from = 0): ChatCitation => {
  const start = text.indexOf(cited, from);
  assert.ok(start >= 0, `"${cited}" is in the text`);
  return { url, start, end: start + cited.length };
};

/** The reply as it renders, with each marker shown as {n}. */
const render = (
  content: string,
  citations: ChatCitation[],
  placed?: Parameters<typeof placeCitationMarks>[3]
) =>
  renderToStaticMarkup(
    createElement(
      Markdown,
      {
        remarkPlugins: [
          remarkGfm,
          [remarkMath, { singleDollarTextMath: false }],
          [remarkCitations, { targets }],
        ],
        components: {
          button: ({ node }) =>
            node?.properties.dataSource ? `<${node.properties.dataCitation}>` : null,
          a: ({ node, href, children }) =>
            node?.properties.dataCitation !== undefined
              ? `{${node.properties.dataCitation}}`
              : createElement('a', { href }, children),
        },
      },
      placeCitationMarks(content, citations, numberOf, placed)
    )
  );

test('a mark goes after the cited text, before the space that follows it', () => {
  const text = 'Rain fell all week. Then it cleared.';
  assert.equal(
    readable(placeCitationMarks(text, [cite(A, text, 'Rain fell all week. ')], numberOf)),
    'Rain fell all week.[1] Then it cleared.'
  );
});

test('two sources on one sentence share one place, in number order', () => {
  const text = 'Rain fell all week.';
  assert.equal(
    readable(placeCitationMarks(text, [cite(B, text, text), cite(A, text, text)], numberOf)),
    'Rain fell all week.[1][2]'
  );
});

test("the provider's own inline link to the cited page becomes the mark", () => {
  const text = 'React 20 shipped ([react.dev](https://a.example/page?utm_source=openai)). Next.';
  const link = '([react.dev](https://a.example/page?utm_source=openai))';
  assert.equal(
    readable(placeCitationMarks(text, [cite(A, text, link)], numberOf)),
    'React 20 shipped[1]. Next.'
  );
});

test('an inline link to another page is kept, with the mark after it', () => {
  const text = 'See [docs](https://other.example/x) for more.';
  const link = '[docs](https://other.example/x)';
  assert.equal(
    readable(placeCitationMarks(text, [cite(A, text, link)], numberOf)),
    'See [docs](https://other.example/x)[1] for more.'
  );
});

test('a citation that does not fit the text, or has no shown source, is left out', () => {
  const text = 'Short.';
  assert.equal(
    placeCitationMarks(
      text,
      [
        { url: A, start: 0, end: 99 },
        { url: A, start: 4, end: 4 },
        { url: 'https://unknown.example/', start: 0, end: 6 },
      ],
      numberOf
    ),
    text
  );
});

test('marks render as markers in text, lists, tables and headings', () => {
  const text = '## Weather\n\n- Rain fell.\n\n| Day | Sky |\n| --- | --- |\n| Mon | Grey |\n';
  const html = render(text, [
    cite(A, text, 'Weather'),
    cite(B, text, 'Rain fell.'),
    cite(A, text, 'Grey'),
  ]);
  assert.match(html, /<h2>Weather\{1\}<\/h2>/);
  assert.match(html, /<li>Rain fell.\{2\}<\/li>/);
  assert.match(html, /<td>Grey\{1\}<\/td>/);
});

test('a mark inside a link moves after the link, so links never nest', () => {
  const text = 'Read [the full report](https://other.example/r) today.';
  const html = render(text, [cite(A, text, 'the full report')]);
  assert.equal(html, '<p>Read <a href="https://other.example/r">the full report</a>{1} today.</p>');
});

test('a mark inside code or math is dropped, leaving the code as written', () => {
  const text = 'Run `npm test` and $$x^2$$ here.\n\n```js\nconst a = 1;\n```\n';
  const html = render(text, [cite(A, text, 'npm'), cite(B, text, 'x^2'), cite(A, text, 'const a')]);
  assert.doesNotMatch(html, /[\uE000\uE001]/);
  assert.match(html, /<code>npm test<\/code>/);
  assert.match(html, /const a = 1;/);
  assert.doesNotMatch(html, /\{\d\}/);
});

test('a reply without citations renders unchanged', () => {
  const text = 'Plain **bold** text.';
  assert.equal(placeCitationMarks(text, [], numberOf), text);
  assert.equal(render(text, []), '<p>Plain <strong>bold</strong> text.</p>');
});

test('text after a marker keeps its own place in the source', () => {
  const text = 'Rain fell. Then sun.';
  const source = placeCitationMarks(text, [cite(A, text, 'Rain fell.')], numberOf);
  const offsets: Array<[string, number | undefined]> = [];
  renderToStaticMarkup(
    createElement(Markdown, {
      remarkPlugins: [[remarkCitations, { targets }]],
      rehypePlugins: [
        () => (tree: { children?: unknown[] }) => {
          const visit = (node: {
            type: string;
            value?: string;
            children?: unknown[];
            position?: { start: { offset?: number } };
          }) => {
            if (node.type === 'text' && node.value?.trim())
              offsets.push([node.value, node.position?.start.offset]);
            (node.children as (typeof node)[] | undefined)?.forEach(visit);
          };
          visit(tree as Parameters<typeof visit>[0]);
        },
      ],
      children: source,
    })
  );
  const after = offsets.find(([value]) => value.includes('Then'));
  assert.ok(after);
  assert.equal(source.slice(after[1]).trimStart().startsWith('Then'), true);
});

test('a source of the project is a marker of its own, never a link', () => {
  const put = (content: string, ...places: number[]) =>
    render(
      content,
      [],
      places.map((at) => ({ at, number: 3 }))
    );
  assert.equal(put('Thirty days.', 11), '<p>Thirty days&lt;3&gt;.</p>');
  // Bold text still ends, and still starts.
  assert.equal(put('**Thirty days.**', 16), '<p><strong>Thirty days.</strong> &lt;3&gt;</p>');
  assert.equal(put('**Thirty** days', 0), '<p>&lt;3&gt;<strong>Thirty</strong> days</p>');
  assert.equal(put('**Thirty** days', 2), '<p><strong>&lt;3&gt;Thirty</strong> days</p>');
  assert.equal(put('A `b` c', 4), '<p>A <code>b</code> c</p>');
  assert.equal(put('Text', 99, -1), '<p>Text</p>');
  // Beside a web source, each as what it is.
  const text = 'Rain fell.';
  assert.equal(
    render(text, [cite(A, text, 'Rain fell')], [{ at: 9, number: 3 }]),
    '<p>Rain fell{1}&lt;3&gt;.</p>'
  );
});
