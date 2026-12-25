// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countDrawnParts, cutDecimals, holdsPictures, toCompactSvgUrl } from './export-svg';

type Part = Parameters<typeof countDrawnParts>[0];

const part = (
  attributes: Record<string, string> = {},
  children: Part[] = [],
  localName = 'rect',
  textContent = ''
): Part => ({
  localName,
  textContent,
  id: attributes.id ?? '',
  children,
  attributes: Object.entries(attributes).map(([name, value]) => ({ name, value })),
});

test('numbers keep two decimals and their place in a path', () => {
  assert.equal(cutDecimals('M10.123456 -0.98765L3 4.5'), 'M10.12 -0.98L3 4.5');
  assert.equal(cutDecimals('a1 1 0 01.53425.5'), 'a1 1 0 01.53.5');
  assert.equal(cutDecimals('M1.23456e-7 2.34567E+3'), 'M1.23456e-7 2.34567E+3');
});

test('an SVG address survives being an attribute and being read back', () => {
  const markup = '<svg id="a"><text fill=\'#fff\'>50% & "more"\né</text></svg>';
  const url = toCompactSvgUrl(markup);
  assert.doesNotMatch(url, /[<>"#&\n]/);
  assert.equal(decodeURIComponent(new URL(url).href.split(',').slice(1).join(',')), markup);
});

test('parts that show each other are counted as often as they are drawn', () => {
  assert.equal(countDrawnParts(part({}, [part(), part()])), 3);
  const levels = Array.from({ length: 9 }, (_, level) =>
    part(
      { id: `a${level}` },
      level ? Array.from({ length: 10 }, () => part({ 'xlink:href': `#a${level - 1}` })) : []
    )
  );
  assert.ok(countDrawnParts(part({}, levels)) > 1e8);
  const patterns = Array.from({ length: 9 }, (_, level) =>
    part(
      { id: `p${level}` },
      level ? Array.from({ length: 10 }, () => part({ fill: `url(#p${level - 1})` })) : []
    )
  );
  assert.ok(countDrawnParts(part({}, patterns)) > 1e8);
  // Met from A first, B would look small, and every later use of B would count too little.
  const loop = part({ id: 'a' }, [part({ id: 'b' }, [part({ href: '#a' }), part()])]);
  const uses = Array.from({ length: 50 }, () => part({ href: '#b' }));
  assert.equal(countDrawnParts(part({}, [loop, ...uses])), Infinity);
  assert.equal(countDrawnParts(part({ href: 'https://example.com/#a', fill: 'url(#gone)' })), 1);
});

test('a fill counts for each part that inherits it, and a marker for each point', () => {
  const pattern = part({ id: 'p' }, [part(), part(), part()]);
  assert.equal(
    countDrawnParts(part({}, [pattern, part({ fill: 'url(#p)' }, [part(), part()])])),
    20
  );
  const marker = part({ id: 'm' }, [part()], 'marker');
  assert.ok(
    countDrawnParts(part({}, [marker, part({ d: 'M0 0L1 1L2 2', style: 'marker:url(#m)' })])) > 14
  );
});

test('a diagram that holds a picture is found', () => {
  const holds = (...children: Part[]) => holdsPictures(part({}, children));
  const style = (css: string) => part({}, [], 'style', css);
  assert.equal(
    holds(
      style('.edge{marker-end:url(#arrow);background-image:none}'),
      part({ 'marker-end': 'url("#arrow")', style: 'fill:red' }),
      part({}, [], 'div', 'metadata: x\\y')
    ),
    false
  );
  assert.ok(holds(part({ src: 'data:image/png;base64,AAAA' }, [], 'img')));
  assert.ok(holds(part({ href: 'data:image/svg+xml,x' }, [], 'image')));
  assert.ok(holds(part({ style: 'background:url( "data:image/svg+xml,x")' })));
  assert.ok(holds(part({ style: 'background:u\\72l(x)' })));
  assert.ok(holds(style("@import 'data:text/css,x'")));
  assert.ok(holds(style(".a{background:image-set('data:image/svg+xml,x' 1x)}")));
});
