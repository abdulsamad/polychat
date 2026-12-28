// Run like compare-slots.test.ts: bundle with esbuild, then `node --test` the output.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { matchModels, readSlashInput, slashCommands } from '@/utils/slash-commands';

const read = (line: string, isWhole = true) => readSlashInput(line, isWhole);
const listed = (line: string) => {
  const input = read(line);
  return input?.type === 'commands' ? input.commands.map(({ id }) => id) : null;
};

test('a slash lists the commands, and letters narrow them down', () => {
  assert.deepEqual(
    listed('/'),
    slashCommands.map(({ id }) => id)
  );
  assert.deepEqual(listed('/s'), ['search']);
  assert.deepEqual(listed('/MO'), ['model']);
  assert.deepEqual(listed('/new'), ['new']);
  assert.deepEqual(listed('/new '), ['new']);
});

test('paths, unknown commands and a slash inside text are text', () => {
  for (const line of [
    '',
    'and/or',
    'use /model here',
    ' /model',
    '/usr/bin',
    '/home',
    '/python/scripts',
    '/search/results',
    '/model/sonnet',
    '/model-list',
    '/search?q=cats',
    '/searching for cats',
    '/new york',
    '/new idea for a story',
    '/ hello',
    '/s hello',
    '//',
    '// a comment',
    '/* a comment */',
    '/1',
  ]) {
    assert.equal(read(line), null, line);
  }
});

test('/model takes what follows as a search', () => {
  assert.deepEqual(read('/model'), { type: 'model', query: '', length: 6 });
  assert.deepEqual(read('/model sonn'), { type: 'model', query: 'sonn', length: 11 });
  assert.deepEqual(read('/Model  gpt 5 '), { type: 'model', query: 'gpt 5', length: 14 });
  // A longer message that starts with it isn't a search for a model.
  assert.equal(read('/model sonn', false), null);
});

test('a tool offers on and off, or only what was asked for', () => {
  assert.deepEqual(read('/search'), {
    type: 'tool',
    id: 'search',
    choices: [true, false],
    length: 7,
  });
  assert.deepEqual(read('/python off'), {
    type: 'tool',
    id: 'python',
    choices: [false],
    length: 11,
  });
});

test('on is a choice as off is, and only by itself', () => {
  assert.deepEqual(read('/search on'), { type: 'tool', id: 'search', choices: [true], length: 10 });
  assert.deepEqual(read('/python ON '), {
    type: 'tool',
    id: 'python',
    choices: [true],
    length: 11,
  });
  assert.equal(read('/search on this day')?.length, 8);
  assert.equal(read('/search on', false)?.length, 8);
});

test('a message after a tool stays, without the command', () => {
  const line = '/search latest news';
  const input = read(line);
  assert.deepEqual(input, { type: 'tool', id: 'search', choices: [true], length: 8 });
  assert.equal(line.slice(input?.length), 'latest news');
  // "off" on the first line of a longer message is part of the message.
  assert.deepEqual(read('/search off', false), {
    type: 'tool',
    id: 'search',
    choices: [true],
    length: 8,
  });
  assert.deepEqual(read('/python offer me a plan')?.length, 8);
});

const models = [
  { name: 'personal/unsonned', text: 'Labs: Unsonned', disabled: false, provider: 'OpenRouter' },
  { name: 'claude-haiku-4-5', text: 'Claude Haiku 4.5', disabled: false, provider: 'Anthropic' },
  { name: 'claude-sonnet-4-5', text: 'Claude Sonnet 4.5', disabled: false, provider: 'Anthropic' },
  { name: 'claude-sonnet-4', text: 'Claude Sonnet 4', disabled: true, provider: 'Anthropic' },
];
const find = (query: string) =>
  matchModels(models, query, ({ provider }) => provider).map(({ name }) => name);

test('models match by plain words, those that start with them first', () => {
  assert.deepEqual(find('sonn'), ['claude-sonnet-4-5', 'personal/unsonned']);
  assert.deepEqual(find('anthropic 4.5'), ['claude-haiku-4-5', 'claude-sonnet-4-5']);
  assert.deepEqual(find('4.5 sonnet'), ['claude-sonnet-4-5']);
});

test('a model is found by its other words too, such as Free', () => {
  const free = matchModels(models, 'free', ({ name }) => (name.includes('haiku') ? 'free' : ''));
  assert.deepEqual(
    free.map(({ name }) => name),
    ['claude-haiku-4-5']
  );
});

test('a loose match, or a model that cannot be picked, is not offered', () => {
  assert.deepEqual(find('cst'), []);
  assert.deepEqual(find('railway ideas'), []);
  assert.equal(find('').includes('claude-sonnet-4'), false);
  assert.equal(find('').length, 3);
});
