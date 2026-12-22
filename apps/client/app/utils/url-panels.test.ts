// Bundle with esbuild, then run node's test runner:
//   esbuild apps/client/app/utils/url-panels.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/url-panels.test.mjs
//   node --test /tmp/url-panels.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { closePanel, openPanel, wasOpenedHere, withPanel, type UrlPanel } from './url-panels';

const at = (pathname: string, search = '', state: unknown = null) => ({
  pathname,
  search,
  hash: '',
  state,
});

/** Where opening the panel leads, and whether it added a history entry. */
const open = (location: ReturnType<typeof at>, panel: UrlPanel, value: string) => {
  const { to, options } = openPanel(location, panel, value);
  const { pathname = '', search = '' } = to as { pathname?: string; search?: string };
  return { location: at(pathname, `?${search}`, options.state), added: !options.replace };
};

test('opening adds one entry, and closing steps back out of it', () => {
  const settings = open(at('/chat', '?a=1'), 'settings', 'byok');
  assert.ok(settings.added);
  assert.equal(settings.location.search, '?a=1&settings=byok');
  assert.ok(wasOpenedHere(settings.location));
  assert.equal(closePanel(settings.location, 'settings'), 'back');
});

test('opened by a link, closing drops the param and stays on the page', () => {
  const step = closePanel(at('/chat', '?a=1&settings=byok'), 'settings');
  assert.ok(step && step !== 'back');
  assert.deepEqual(step.to, { pathname: '/chat', search: 'a=1', hash: '' });
  assert.ok(step.options.replace);
});

test('after a reload the entry is still stepped out of, but not taken for a press', () => {
  const reloaded = at('/chat', '?settings=byok', {
    hasPanelEntry: true,
    panelOpenedOn: 'an earlier page load',
  });
  assert.equal(closePanel(reloaded, 'settings'), 'back');
  assert.equal(wasOpenedHere(reloaded), false);
});

test('two panels share an entry, so closing either never reopens the other', () => {
  const settings = open(at('/compare'), 'settings', 'general');
  const both = open(settings.location, 'suite', 'run-1');
  assert.equal(both.added, false);
  const step = closePanel(both.location, 'settings');
  assert.ok(step && step !== 'back');
  const { search } = step.to as { search: string };
  assert.equal(search, 'suite=run-1');
  assert.equal(closePanel(at('/compare', `?${search}`, step.options.state), 'suite'), 'back');
});

test('pressing open again after a reload counts as a press, without a second entry', () => {
  const linked = open(at('/missing', '?settings=byok'), 'settings', 'general');
  assert.equal(linked.added, false);
  assert.ok(wasOpenedHere(linked.location));
  assert.notEqual(closePanel(linked.location, 'settings'), 'back');
});

test('closing a panel that is not open does nothing', () => {
  assert.equal(closePanel(at('/compare', '?suite=run-1'), 'settings'), null);
});

test('a return path keeps its query and replaces an earlier section', () => {
  assert.equal(
    withPanel('/chat?settings=tools&a=1', 'settings', 'byok'),
    '/chat?settings=byok&a=1'
  );
  assert.equal(withPanel('/', 'settings', 'byok'), '/?settings=byok');
});
