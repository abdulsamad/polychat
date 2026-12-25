// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countDrawnParts, cutDecimals, hasUncountedParts, toCompactSvgUrl } from './export-svg';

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

test('drawings that repeat parts out of sight are found', () => {
  const style = (css: string) => part({}, [], 'style', css);
  const gradient = part({ id: 'g' }, [part({}, [], 'stop')], 'linearGradient');
  const pattern = part({ id: 'p' }, [part()], 'pattern');
  const hides = (...children: Part[]) => hasUncountedParts(part({}, children));
  assert.equal(hides(gradient, style('.a{fill:url(#g)} .b{fill:red}')), false);
  assert.equal(hides(part({ fill: 'url(#p)', 'aria-label': 'a\\b' }), pattern), false);
  assert.equal(hides(part({ href: 'data:image/png;base64,AAAA' })), false);
  assert.ok(hides(pattern, style('.a{fill:url(#p)}')));
  assert.ok(hides(pattern, style('.a{fill:u\\72l(#p)}')));
  assert.ok(hides(gradient, style('.a{--b:url(#g)}')));
  assert.ok(hides(part({ style: '--b:url(#p)' }), pattern));
  assert.ok(hides(part({ fill: 'u\\72l(#p)' }), pattern));
  assert.ok(hides(part({ href: '#%70' }), pattern));
  assert.ok(hides(part({ fill: 'url(#%70)' }), pattern));
  assert.ok(hides(gradient, style('.a{fill:url(#%67)}')));
  assert.equal(hides(part({ href: '#p' }), pattern), false);
  assert.equal(hides(part({ fill: "url('#p')" }), pattern), false);
  assert.equal(hides(part({ href: 'https://example.com/#p' }), pattern), false);
  for (const fill of [
    'url(\\23 p)',
    'url(#p )',
    'url( #p)',
    'url("#p" )',
    'url(#p) url(#\\70)',
    'url(#q)',
  ]) {
    assert.ok(hides(part({ fill }), pattern), fill);
  }
  for (const href of ['#\np', '\t#p', '#p ', '#q', '', 'data:image/svg+xml,x', 'x.svg#p']) {
    assert.ok(hides(part({ href }), pattern), JSON.stringify(href));
  }
  assert.ok(hides(part({ style: 'fill:u\\72l(#p)' }), pattern));
  assert.ok(hides(part({ href: ' data:ima\nge/svg+xml;base64,AAAA' })));
  assert.ok(hides(part({ attributeName: 'xlink:href', to: '#p' }, [], 'set')));
});
