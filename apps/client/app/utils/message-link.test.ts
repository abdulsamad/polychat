// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/message-link.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/message-link.test.mjs
//   node --test /tmp/message-link.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getMessageLink, readLinkedMessage, withoutLinkedMessage } from './message-link';

const found = { snippet: { before: 'my ', match: 'secret', after: '' }, query: 'secret' };

test('a link names the message, and keeps the words out of the address', () => {
  const { to, state } = getMessageLink('chat', 'a&b=c', found);
  assert.equal(to.pathname, '/chat');
  assert.equal(readLinkedMessage(to.search), 'a&b=c');
  assert.ok(!to.search.includes('secret'));
  assert.deepEqual(state, { found });
});

test('an address without a message names none', () => {
  assert.equal(readLinkedMessage('?settings=keys'), null);
});

test('once used, only the message and its words go', () => {
  const { to, options } = withoutLinkedMessage({
    pathname: '/chat',
    search: '?settings=keys&m=one',
    hash: '#x',
    state: { found, hasPanelEntry: true },
  });
  assert.deepEqual(to, { pathname: '/chat', search: 'settings=keys', hash: '#x' });
  assert.equal(options.replace, true);
  assert.deepEqual(options.state, { hasPanelEntry: true });
  const bare = withoutLinkedMessage({ pathname: '/c', search: '?m=one', hash: '', state: null });
  assert.deepEqual(bare.to, { pathname: '/c', search: '', hash: '' });
  assert.equal(bare.options.state, null);
});
